'use client';

/**
 * EBATT-337 Sprint 2 — PackageChecklistRow.
 *
 * Presentational per-row renderer extracted from `PackageBuilderPanel` (plan
 * FB-1, line-budget) — mirrors the shipped EBATT-334 Sprint-3
 * `VendorDocumentAttachments` extraction. Renders one deliverable-checklist
 * `<li>`: label, state badge (word + colour), filed-doc line, and the per-row
 * actions (open owning tool / compile link, Upload, N/A toggle). Upload-modal
 * and dismissal state are owned by the parent; this component only raises the
 * `onUpload` / `onToggleNa` callbacks.
 */
import * as React from 'react';
import type { DocTypeV2 } from '@/lib/doc-register/types';
import type {
  ChecklistRow,
  ChecklistState,
} from '@/lib/project-workspace/package-checklist';

/** Word + colour per checklist state (never colour-only — a11y, matches PhasePanel). */
const STATE_STYLES: Record<ChecklistState, string> = {
  generated: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  uploaded: 'bg-blue-500/15 text-blue-300 border-blue-500/40',
  'vendor-pending': 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  missing: 'bg-slate-700/40 text-slate-400 border-slate-600',
  na: 'bg-slate-700/40 text-slate-500 border-slate-700',
};

const STATE_LABELS: Record<ChecklistState, string> = {
  generated: 'Generated',
  uploaded: 'Uploaded',
  'vendor-pending': 'Vendor pending',
  missing: 'Missing',
  na: 'N/A',
};

export interface PackageChecklistRowProps {
  row: ChecklistRow;
  projectId: string;
  onUpload: (docType: DocTypeV2) => void;
  onToggleNa: (key: string) => void;
}

export default function PackageChecklistRow({
  row,
  projectId,
  onUpload,
  onToggleNa,
}: PackageChecklistRowProps): React.ReactElement {
  const { slot, state, docs } = row;
  const dismissible = slot.kind !== 'placeholder';
  const isNa = state === 'na';
  return (
    <li
      data-testid="package-checklist-row"
      data-slot={slot.key}
      data-state={state}
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 py-2 ${isNa ? 'opacity-60' : ''}`}
    >
      <span className="min-w-0 flex-1 truncate text-sm text-slate-200">
        {slot.label}
      </span>
      <span
        className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs font-medium ${STATE_STYLES[state]}`}
      >
        {STATE_LABELS[state]}
      </span>
      {docs.length > 0 ? (
        <span className="w-full truncate text-xs text-slate-500">
          {docs[0].title} · Rev {docs[0].revisionLetter}
        </span>
      ) : null}
      <div className="flex shrink-0 items-center gap-2">
        {!isNa && slot.action ? (
          <a
            href={slot.action.href(projectId)}
            data-testid="package-row-action"
            className="inline-flex items-center rounded-md border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20"
          >
            {slot.action.label}
          </a>
        ) : null}
        {!isNa && dismissible ? (
          <button
            type="button"
            data-testid="package-row-upload"
            onClick={() => onUpload(slot.docTypes[0])}
            className="inline-flex items-center rounded-md border border-slate-600 bg-slate-700/40 px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-slate-700"
          >
            Upload
          </button>
        ) : null}
        {dismissible ? (
          <button
            type="button"
            data-testid="package-row-na"
            onClick={() => onToggleNa(slot.key)}
            className="inline-flex items-center rounded-md px-2 py-1 text-xs text-slate-500 hover:text-slate-300"
          >
            {isNa ? 'Restore' : 'Not applicable'}
          </button>
        ) : null}
      </div>
    </li>
  );
}

"use client";

/**
 * DocumentRow (EBATT-219 Sprint 2, FR-housekeep-2).
 *
 * Per-document row lifted verbatim from DocumentsCard.tsx to bring that file
 * under the 300-line gate: the <button role="row"> plus the conditional
 * Regenerate sub-block. DOM/classNames/aria are unchanged so the existing
 * documents-card*.test.tsx regression suites stay green.
 *
 * Named `DocumentRow` (not `DocumentsCardRow`) because `DocumentsCardRow` is the
 * row *data type* from @/lib/doc-register/queries; the file name keeps the
 * spec-mandated `DocumentsCardRow.tsx`.
 */
import React from "react";
import DocStatusBadge from "@/components/documents/DocStatusBadge";
import type { DocumentsCardRow } from "@/lib/doc-register/queries";
import {
  formatDate,
  getDocTypeLabel,
} from "@/components/projects/documentsCardHelpers";

export interface DocumentRowProps {
  doc: DocumentsCardRow;
  /** Whether this row's drawer is currently open (accepted for API parity). */
  isExpanded: boolean;
  /** Called with the row id when the row button is clicked. */
  onOpen: (docId: string) => void;
  /** Registers the row button ref so the parent can restore focus on close. */
  registerRef: (docId: string, el: HTMLButtonElement | null) => void;
  /** Whether the Regenerate sub-block should render (S3 doc within the window). */
  showRegenerate: boolean;
  isPending: boolean;
  /** Days left in the free-regeneration window (button label + aria). */
  daysRemaining: number;
  onRegenerate: (doc: DocumentsCardRow, e: React.MouseEvent) => void;
}

export function DocumentRow({
  doc: row,
  onOpen,
  registerRef,
  showRegenerate,
  isPending,
  daysRemaining,
  onRegenerate,
}: DocumentRowProps): React.ReactElement {
  return (
    <React.Fragment>
      <button
        ref={(el) => {
          registerRef(row.id, el);
        }}
        type="button"
        role="row"
        onClick={() => onOpen(row.id)}
        className="w-full grid grid-cols-[1fr_auto_auto_auto] gap-3 px-2 py-2 text-sm text-left hover:bg-slate-700/30 rounded focus:outline focus:outline-2 focus:outline-cyan-400"
      >
        <span role="gridcell" className="flex flex-col min-w-0">
          <span className="text-slate-200 truncate">{row.title}</span>
          <span className="text-xs text-slate-500 truncate">
            {getDocTypeLabel(row.docType)} · {row.docNumber}
          </span>
        </span>
        <span
          role="gridcell"
          className="font-mono text-slate-300 text-xs self-center flex items-center gap-1.5"
        >
          Rev {row.revisionLetter}
          {row.latestVersionSealedExternally === 1 && (
            <span
              aria-label="Sealed externally"
              className="inline-flex items-center gap-0.5 rounded-full bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 16 16"
                fill="currentColor"
                className="w-3 h-3"
                aria-hidden="true"
              >
                <path
                  fillRule="evenodd"
                  d="M8 1a3.5 3.5 0 0 0-3.5 3.5V7H4a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-.5V4.5A3.5 3.5 0 0 0 8 1Zm2 6V4.5a2 2 0 1 0-4 0V7h4Z"
                  clipRule="evenodd"
                />
              </svg>
              <span className="hidden sm:inline">Sealed</span>
            </span>
          )}
        </span>
        <span role="gridcell" className="self-center">
          <DocStatusBadge status={row.currentStatus} />
        </span>
        <span role="gridcell" className="text-xs text-slate-500 self-center">
          {formatDate(row.updatedAt)}
        </span>
      </button>
      {showRegenerate && (
        <div className="pl-2 pb-2">
          <button
            type="button"
            onClick={(e) => onRegenerate(row, e)}
            disabled={isPending}
            aria-label={`Regenerate ${row.docNumber} — free, ${daysRemaining} days left`}
            className="text-xs px-2 py-1 rounded border border-purple-500/40 text-purple-300 hover:bg-purple-600/20 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isPending
              ? "Regenerating…"
              : `Regenerate (free · ${daysRemaining} days left)`}
          </button>
        </div>
      )}
    </React.Fragment>
  );
}

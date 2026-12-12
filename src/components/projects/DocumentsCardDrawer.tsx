"use client";

/**
 * DocumentsCardDrawer (EBATT-219 Sprint 2, FR-housekeep-2).
 *
 * Slide-in drawer extracted verbatim from DocumentsCard.tsx to bring that file
 * under the 300-line gate. Hosts <RevisionHistoryPanel> inside a createPortal
 * dialog. JSX is lifted unchanged — identical role="dialog"/aria-modal/
 * aria-labelledby and classNames — so existing tests stay green. No behaviour
 * change.
 *
 * The Escape + focus-trap effects remain in the parent (DocumentsCard); they
 * operate on `drawerRef`, which is passed down and attached to the dialog here.
 */
import React from "react";
import { createPortal } from "react-dom";
import RevisionHistoryPanel from "@/components/documents/RevisionHistoryPanel";

export interface DocumentsCardDrawerProps {
  /** Id of the open document, or null when the drawer is closed. */
  openDocId: string | null;
  projectId: string;
  /** Closes the drawer (parent restores focus to the triggering row). */
  onClose: () => void;
  /** Ref attached to the dialog element so the parent can run its focus-trap. */
  drawerRef: React.RefObject<HTMLDivElement | null>;
}

export function DocumentsCardDrawer({
  openDocId,
  projectId,
  onClose,
  drawerRef,
}: DocumentsCardDrawerProps): React.ReactElement | null {
  if (!openDocId || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="fixed inset-0 bg-black/60" />
      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="doc-drawer-heading"
        className="relative w-full max-w-md bg-slate-900 border-l border-slate-700 shadow-xl overflow-y-auto"
      >
        <header className="px-4 py-3 border-b border-slate-700 flex items-center justify-between">
          <h3
            id="doc-drawer-heading"
            className="text-sm font-medium text-slate-200"
          >
            Revision History
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 text-xs"
            aria-label="Close revision history"
          >
            Close
          </button>
        </header>
        <RevisionHistoryPanel docId={openDocId} projectId={projectId} />
      </div>
    </div>,
    document.body,
  );
}

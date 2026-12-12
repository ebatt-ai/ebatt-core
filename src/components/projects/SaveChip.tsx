/**
 * SaveChip (EBATT-328 Sprint 1).
 *
 * Pure presentational save-state chip — no data fetching, no context; parents
 * own the state. Three states:
 *   - saved:   "Saved to {projectName} ✓" + a "View in project" Link to
 *              /projects/{projectId} (link omitted when projectId is falsy).
 *   - unsaved: a button reading {saveLabel} that fires onSave.
 *   - saving:  the unsaved button, disabled, reading "Saving…".
 *
 * Consumed by the four save surfaces (IEEE 485, H2, battery shortlist, Design
 * Studio) starting in Sprint 3. Tailwind idiom mirrors sibling
 * src/components/projects/DrawingsCard.tsx (muted/active slate + emerald link).
 */
"use client";

import React from "react";
import Link from "next/link";

export interface SaveChipProps {
  /** True once the work is persisted to the active project. */
  saved: boolean;
  /** Active project name, shown in the saved label. */
  projectName?: string | null;
  /** Active project id — drives the "View in project" href. */
  projectId?: string | null;
  /** Label for the unsaved (call-to-action) state. Default "Save to project". */
  saveLabel?: string;
  /** Fired when the user clicks the unsaved chip. */
  onSave: () => void;
  /** In-flight flag — disables the button and shows a saving label. */
  saving?: boolean;
  /** Optional test id. */
  testId?: string;
}

export function SaveChip({
  saved,
  projectName,
  projectId,
  saveLabel = "Save to project",
  onSave,
  saving = false,
  testId,
}: SaveChipProps): React.ReactElement {
  if (saved) {
    return (
      <span
        data-testid={testId}
        className="inline-flex items-center gap-2 rounded-md bg-slate-800/60 px-2.5 py-1 text-sm text-slate-200"
      >
        <span>{projectName ? `Saved to ${projectName} ✓` : "Saved ✓"}</span>
        {projectId ? (
          <>
            <span aria-hidden="true" className="text-slate-500">
              ·
            </span>
            <Link
              href={`/projects/${projectId}`}
              className="text-emerald-400 hover:underline"
            >
              View in project
            </Link>
          </>
        ) : null}
      </span>
    );
  }

  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onSave}
      disabled={saving}
      className="inline-flex items-center rounded-md bg-emerald-600/90 px-2.5 py-1 text-sm font-medium text-white hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {saving ? "Saving…" : saveLabel}
    </button>
  );
}

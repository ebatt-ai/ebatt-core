"use client";

import React from "react";

/**
 * EBATT-553 (#1239): in a project chat a tool can run on a value the model passed instead of
 * the one the project holds (D-4). The wrapper (project-held-inputs.ts) writes that as
 * `projectBasisNote`; this shows it under the tool's card so the user sees it too.
 */
export function ProjectBasisNote({ output }: { output: unknown }): React.ReactElement | null {
  const note = (output as { projectBasisNote?: unknown } | null | undefined)?.projectBasisNote;
  if (typeof note !== "string" || note === "") return null;
  return (
    <div
      role="status"
      data-testid="project-basis-note"
      className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2"
    >
      <p className="text-xs font-semibold text-amber-300">Not the project&apos;s saved value</p>
      <p className="mt-1 text-xs text-amber-200/90">{note}</p>
    </div>
  );
}

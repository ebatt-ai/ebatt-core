/**
 * DrawingsCard (EBATT-322 Sprint 2).
 * Pure presentational — lists the Layout Plan and Elevations slots, plus a
 * 3D Snapshot row only when an older set filed one (`floor3dDocId` set;
 * EBATT-758, OD-2), from the already-hydrated
 * `project.drawingSet` (`project_contexts.drawing_set_json`, mapped at
 * hydrate.ts:216). A generated slot renders a "Preview" link to the
 * owner-scoped Sprint-1 download route; an ungenerated slot renders a muted
 * "Not generated". A footer "Generate drawings" CTA always renders, routing
 * to the Design Studio drawings panel with this project active (`?projectId=`,
 * EBATT-547) — visible whether or not any drawing exists.
 *
 * No "use client", no hooks — mirrors QuotesCard.tsx. Preview hrefs byte-match
 * the live Sprint-1 route contract (path + required `projectId` query param)
 * and the already-landed DrawingsPanel.tsx:121 repoint.
 */
import React from "react";
import type { DrawingSetRef } from "@/lib/project-context/types";

interface DrawingsCardProps {
  projectId: string;
  drawingSet: DrawingSetRef | null;
}

const ROWS: ReadonlyArray<{
  key: keyof Pick<
    DrawingSetRef,
    "floorDocId" | "elevationDocId" | "floor3dDocId"
  >;
  label: string;
}> = [
  { key: "floorDocId", label: "Layout Plan" },
  { key: "elevationDocId", label: "Elevations" },
  { key: "floor3dDocId", label: "3D Snapshot" },
];

export default function DrawingsCard({
  projectId,
  drawingSet,
}: DrawingsCardProps): React.ReactElement {
  return (
    <section
      data-testid="drawings-card"
      className="rounded-lg border border-slate-700/60 bg-slate-800/40 p-4 space-y-3"
    >
      <header className="flex items-baseline justify-between">
        <h2 className="text-sm font-medium text-slate-200">Drawings</h2>
      </header>

      <ul className="divide-y divide-slate-700/60">
        {/* EBATT-758 (OD-2): no FLOOR3D is issued without a 3D snapshot, so an empty 3D slot is not listed. */}
        {ROWS.filter((row) => row.key !== "floor3dDocId" || Boolean(drawingSet?.[row.key])).map((row) => {
          // Truthiness (not `!= null`) so an empty-string id also falls to the
          // muted state — generated refs write real ids (R3).
          const id = drawingSet?.[row.key];
          return (
            <li
              key={row.key}
              className="flex items-center justify-between px-2 py-2 text-sm"
            >
              <span className="text-slate-200">{row.label}</span>
              {id ? (
                <a
                  href={`/api/v1/doc-register/${id}/download?projectId=${encodeURIComponent(projectId)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid={`drawing-preview-${row.key}`}
                  className="text-emerald-400 hover:underline"
                >
                  Preview
                </a>
              ) : (
                <span data-empty="true" className="text-slate-500">
                  Not generated
                </span>
              )}
            </li>
          );
        })}
      </ul>

      <footer>
        <a
          href={`/design-studio?projectId=${encodeURIComponent(projectId)}&panel=drawings`}
          data-testid="drawings-generate-cta"
          className="inline-flex items-center text-sm text-emerald-400 hover:underline"
        >
          Generate drawings
        </a>
      </footer>
    </section>
  );
}

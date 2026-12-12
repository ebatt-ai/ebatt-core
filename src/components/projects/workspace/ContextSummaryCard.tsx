/**
 * EBATT-320 Sprint 3: ContextSummaryCard — the ProjectContext requirement
 * fields, each a deep link into its owning tool carrying `?projectId=`.
 *
 * Presentational and self-contained: no `"use client"`, no hooks, plain `<a>`
 * anchors (mirrors `StageRail.tsx` and every existing project card). Each field
 * renders its formatted value as a link; an unset field renders a muted
 * "Not set" that *still* links to the same tool so the user can go fill it in
 * (spec §3 point 4). Composition into `ProjectPageClient` is Sprint 5 — this
 * sprint ships the card as a standalone, unit-tested component.
 */
import * as React from "react";
import type { ProjectContext } from "@/lib/project-context/types";
import { SUMMARY_FIELDS } from "@/lib/project-workspace/field-links";
import { batteryReviewStatusLine, type BatteryReviewState } from "@/lib/batteries/review-caveat";

export interface ContextSummaryCardProps {
  project: ProjectContext;
  /** EBATT-719: the selected catalogue battery's review status, read by the page at render time. */
  batteryReviewStatus?: BatteryReviewState | null;
}

export default function ContextSummaryCard({
  project,
  batteryReviewStatus = null,
}: ContextSummaryCardProps): React.ReactElement {
  return (
    <section
      data-testid="context-summary-card"
      className="rounded-lg border border-slate-700 bg-slate-800/40 p-4"
    >
      <h2 className="mb-3 text-sm font-semibold text-slate-200">
        Project requirements
      </h2>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
        {SUMMARY_FIELDS.map((field) => {
          const value = field.value(project);
          const isEmpty = value === null;
          return (
            <div
              key={field.label}
              data-field={field.label}
              className="flex items-center justify-between gap-3"
            >
              <dt className="text-xs text-slate-400">{field.label}</dt>
              <dd className="text-sm">
                <a
                  href={field.href(project.id)}
                  data-empty={isEmpty ? "true" : undefined}
                  className={
                    isEmpty
                      ? "text-slate-500 hover:text-slate-400"
                      : "text-cyan-400 hover:text-cyan-300"
                  }
                >
                  {isEmpty ? "Not set" : value}
                </a>
              </dd>
            </div>
          );
        })}
      </dl>
      {batteryReviewStatus ? (
        <p data-testid="context-summary-battery-review" className="mt-3 text-xs text-slate-400">
          {batteryReviewStatusLine(batteryReviewStatus)}
        </p>
      ) : null}
    </section>
  );
}

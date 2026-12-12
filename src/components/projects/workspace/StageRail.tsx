/**
 * EBATT-320 Sprint 2: StageRail — the project stage rail.
 *
 * Renders one `PhaseStatusPill` per phase rollup in the array order produced by
 * `computePhaseStatuses` (already `PHASE_ORDER`, E1→E6), inside a semantic
 * `<nav>`. Pure render over the Sprint 1 `PhaseRollup[]`; no `"use client"`, no
 * hooks, no data fetching. Composition into `ProjectPageClient` is Sprint 5 —
 * this sprint ships the rail as a standalone, unit-tested component.
 */
import * as React from "react";
import type { PhaseRollup } from "@/lib/project-workspace/aggregate";
import PhaseStatusPill from "./PhaseStatusPill";

export interface StageRailProps {
  projectId: string;
  rollups: PhaseRollup[];
}

export default function StageRail({
  projectId,
  rollups,
}: StageRailProps): React.ReactElement {
  return (
    <nav
      aria-label="Project phase progress"
      data-testid="stage-rail"
      data-project-id={projectId}
      className="flex flex-wrap gap-2"
    >
      {rollups.map((r) => (
        <PhaseStatusPill key={r.phase} rollup={r} />
      ))}
    </nav>
  );
}

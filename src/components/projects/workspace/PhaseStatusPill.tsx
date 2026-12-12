/**
 * EBATT-320 Sprint 2: PhaseStatusPill — one stage-rail pill for a single
 * engineer-phase (E1–E6).
 *
 * Presentational and self-contained: the pill *is* the anchor
 * (`<a href="#phase-{key}">`), so it is keyboard-focusable and the whole chip is
 * the click target that scrolls to the phase panel (panel ids land in Sprint 4;
 * the anchor is a forward reference until then). Colour is driven by the phase's
 * aggregate `PhaseStatus`; the `n/m` count and the `data-status` attribute pair
 * the meaning with the colour so status is never colour-only (spec §7). Mirrors
 * `StageBadge.tsx` — no `"use client"`, no hooks.
 */
import * as React from "react";
import type { PhaseRollup, PhaseStatus } from "@/lib/project-workspace/aggregate";
import { PHASE_META } from "@/lib/project-workspace/phase-model";

export interface PhaseStatusPillProps {
  rollup: PhaseRollup;
}

/** Verbatim from spec §5 Sprint 2 — exhaustive over the four `PhaseStatus` values. */
const STATUS_STYLES: Record<PhaseStatus, string> = {
  "not-started": "bg-slate-700/40 text-slate-400 border-slate-600",
  "in-progress": "bg-blue-500/15 text-blue-300 border-blue-500/40",
  complete: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40",
  stale: "bg-amber-500/15 text-amber-300 border-amber-500/40",
};

export default function PhaseStatusPill({
  rollup,
}: PhaseStatusPillProps): React.ReactElement {
  const { phase, status, completeCount, totalCount } = rollup;
  const label = PHASE_META[phase].label;
  return (
    <a
      href={`#phase-${phase}`}
      data-phase={phase}
      data-status={status}
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${STATUS_STYLES[status]}`}
    >
      <span>
        {phase} · {label}
      </span>
      <span className="tabular-nums opacity-80">
        {completeCount}/{totalCount}
      </span>
    </a>
  );
}

/**
 * EBATT-320 Sprint 5: NextStepHint — the computed "what do I do next?" banner.
 *
 * Presentational and self-contained: no `"use client"`, no hooks, a plain
 * keyboard-focusable `<a>` anchor (mirrors `StageRail.tsx` / `PhasePanel.tsx`).
 * Given the `NextStep` computed by `computeNextStep(rollups)`, it names the first
 * non-complete phase (`PHASE_META[nextStep.phase].label`) and offers its
 * primary CTA (`nextStep.label` → `nextStep.href(projectId)`). When every phase
 * is complete, `computeNextStep` returns `null` and this component renders
 * nothing (hidden entirely — spec §3 / §5 Sprint 5). Composition into
 * `ProjectPageClient` is done in this same sprint.
 */
import * as React from "react";
import type { NextStep } from "@/lib/project-workspace/aggregate";
import { PHASE_META } from "@/lib/project-workspace/phase-model";

export interface NextStepHintProps {
  projectId: string;
  nextStep: NextStep | null;
}

export default function NextStepHint({
  projectId,
  nextStep,
}: NextStepHintProps): React.ReactElement | null {
  if (nextStep === null) return null;
  const phaseLabel = PHASE_META[nextStep.phase].label;
  return (
    <div
      data-testid="next-step-hint"
      data-phase={nextStep.phase}
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-4 py-3"
    >
      <p className="text-sm text-slate-200">
        <span className="text-slate-400">Next:</span>{" "}
        <span className="font-medium text-slate-100">{phaseLabel}</span>
      </p>
      <a
        href={nextStep.href(projectId)}
        data-testid="next-step-cta"
        className="inline-flex items-center rounded-md border border-cyan-500/50 bg-cyan-500/15 px-3 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-500/25"
      >
        {nextStep.label}
      </a>
    </div>
  );
}

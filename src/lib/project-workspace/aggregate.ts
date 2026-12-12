import type { WorkflowStage, StageStatus } from '@/lib/project-context/types';
import type { EngineerPhase } from './phase-model';
import { PHASE_ORDER, PHASE_META } from './phase-model';

/** Phase-level rollup status (distinct from the stage-level `StageStatus`). */
export type PhaseStatus = 'not-started' | 'in-progress' | 'complete' | 'stale';

/**
 * Rolls a phase's member stage statuses into a single `PhaseStatus`.
 *
 * Precedence: all member stages `complete` → `complete`; else any `stale`
 * member → `stale`; else any `touched` or `complete` member → `in-progress`;
 * else `not-started`. Staleness is checked before in-progress so a phase with a
 * stale member surfaces "needs re-run" rather than reading as done (spec §2
 * "Stale semantics"). An unset stage key defaults to `not-started`.
 */
export function aggregatePhaseStatus(
  stageStatuses: Record<WorkflowStage, StageStatus>,
  stages: readonly WorkflowStage[],
): PhaseStatus {
  const vals = stages.map((s) => stageStatuses[s] ?? 'not-started');
  if (vals.every((v) => v === 'complete')) return 'complete';
  if (vals.some((v) => v === 'stale')) return 'stale';
  if (vals.some((v) => v === 'touched' || v === 'complete')) return 'in-progress';
  return 'not-started';
}

export interface PhaseRollup {
  phase: EngineerPhase;
  status: PhaseStatus;
  /** Count of this phase's member stages whose status is `complete`. */
  completeCount: number;
  /** Total member stages in this phase (`stages.length`). */
  totalCount: number;
}

/**
 * One rollup per phase, in `PHASE_ORDER`, computed over a project's stage-status
 * record. Pure and O(10) over the record per call.
 */
export function computePhaseStatuses(
  stageStatuses: Record<WorkflowStage, StageStatus>,
): PhaseRollup[] {
  return PHASE_ORDER.map((phase) => {
    const { stages } = PHASE_META[phase];
    const completeCount = stages.filter(
      (s) => (stageStatuses[s] ?? 'not-started') === 'complete',
    ).length;
    return {
      phase,
      status: aggregatePhaseStatus(stageStatuses, stages),
      completeCount,
      totalCount: stages.length,
    };
  });
}

export interface NextStep {
  phase: EngineerPhase;
  /** The phase's `primaryAction.label`. */
  label: string;
  href: (projectId: string) => string;
}

/**
 * The first phase in `PHASE_ORDER` whose status is not `complete`, mapped to its
 * primary action. Returns `null` when every phase is complete.
 */
export function computeNextStep(rollups: PhaseRollup[]): NextStep | null {
  const next = rollups.find((r) => r.status !== 'complete');
  if (!next) return null;
  const { primaryAction } = PHASE_META[next.phase];
  return {
    phase: next.phase,
    label: primaryAction.label,
    href: primaryAction.href,
  };
}

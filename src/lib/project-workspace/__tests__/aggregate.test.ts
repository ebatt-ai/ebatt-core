import { describe, it, expect } from 'vitest';
import type { WorkflowStage, StageStatus } from '@/lib/project-context/types';
import {
  aggregatePhaseStatus,
  computePhaseStatuses,
  computeNextStep,
} from '../aggregate';
import { PHASE_ORDER, PHASE_META } from '../phase-model';

const ALL_STAGES: readonly WorkflowStage[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** Full 10-key stage-status record (all `not-started`) with optional overrides. */
function makeStatuses(
  overrides: Partial<Record<WorkflowStage, StageStatus>> = {},
): Record<WorkflowStage, StageStatus> {
  const base = {} as Record<WorkflowStage, StageStatus>;
  for (const s of ALL_STAGES) base[s] = 'not-started';
  return { ...base, ...overrides };
}

describe('aggregatePhaseStatus', () => {
  it('returns complete when all member stages are complete', () => {
    const statuses = makeStatuses({ 1: 'complete', 2: 'complete' });
    expect(aggregatePhaseStatus(statuses, [1, 2])).toBe('complete');
  });

  it('returns stale when a member is stale even if the rest are complete', () => {
    const statuses = makeStatuses({ 3: 'complete', 4: 'stale' });
    expect(aggregatePhaseStatus(statuses, [3, 4])).toBe('stale');
  });

  it('returns in-progress when a member is touched and the rest are not-started', () => {
    const statuses = makeStatuses({ 5: 'touched' });
    expect(aggregatePhaseStatus(statuses, [5, 6])).toBe('in-progress');
  });

  it('returns not-started when member stage keys are missing (?? default)', () => {
    // Deliberately empty record: stageStatuses[1]/[2] are undefined, so the
    // `?? "not-started"` default in aggregatePhaseStatus must apply.
    const sparse = {} as Record<WorkflowStage, StageStatus>;
    expect(aggregatePhaseStatus(sparse, [1, 2])).toBe('not-started');
  });
});

describe('computePhaseStatuses', () => {
  it('returns six rollups in E1..E6 order with correct status and counts', () => {
    const statuses = makeStatuses({ 1: 'complete', 2: 'complete', 3: 'complete' });
    const rollups = computePhaseStatuses(statuses);

    expect(rollups.map((r) => r.phase)).toEqual([...PHASE_ORDER]);

    // E1 stages [1,2] both complete.
    expect(rollups[0]).toMatchObject({
      phase: 'E1',
      status: 'complete',
      completeCount: 2,
      totalCount: 2,
    });
    // E2 stages [3,4]: 3 complete, 4 not-started → in-progress, 1/2.
    expect(rollups[1]).toMatchObject({
      phase: 'E2',
      status: 'in-progress',
      completeCount: 1,
      totalCount: 2,
    });
    // E4 stages [9] not-started → not-started, 0/1.
    expect(rollups[3]).toMatchObject({
      phase: 'E4',
      status: 'not-started',
      completeCount: 0,
      totalCount: 1,
    });
  });
});

describe('computeNextStep', () => {
  it('returns the first non-complete phase in PHASE_ORDER', () => {
    // E1 (stages 1,2) complete; every later phase not-started.
    const statuses = makeStatuses({ 1: 'complete', 2: 'complete' });
    const next = computeNextStep(computePhaseStatuses(statuses));

    expect(next).not.toBeNull();
    expect(next?.phase).toBe('E2');
    expect(next?.label).toBe(PHASE_META.E2.primaryAction.label);
    expect(next?.href('proj-1')).toBe(
      '/tools/ieee-485-battery-sizing?projectId=proj-1',
    );
  });

  it('returns null when every phase is complete', () => {
    const statuses = makeStatuses({
      1: 'complete',
      2: 'complete',
      3: 'complete',
      4: 'complete',
      5: 'complete',
      6: 'complete',
      7: 'complete',
      8: 'complete',
      9: 'complete',
      10: 'complete',
    });
    const rollups = computePhaseStatuses(statuses);

    expect(rollups.every((r) => r.status === 'complete')).toBe(true);
    expect(computeNextStep(rollups)).toBeNull();
  });
});

/**
 * EBATT-BUGFIX-3050 — project-workflow design margin through the REAL engine.
 *
 * Only `server-only` and the D1 query module are mocked: the executor runs
 * `calculateIEEE485BatterySize` for real, so this file proves the reporting
 * half end-to-end — the stored `sizing_result_json` (which the design-package
 * report reads) and the stored `input_params` carry the chemistry-resolved
 * margin and its true provenance (ADR-077 / OD-52 b).
 *
 * Fixtures are the workflow's own defaults (48 V, 100 A continuous, 4 h,
 * 25 °C); only the chemistry and an optional carried margin vary.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

vi.mock('@/lib/project-workflow/queries', () => ({
  getProjectWorkflow: vi.fn(),
  updateWorkflowResult: vi.fn(),
  updateWorkflowStep: vi.fn(),
  updateWorkflowStepWithParams: vi.fn(),
}));

import { executeSizingStep } from '@/lib/project-workflow/step-executors';
import {
  getProjectWorkflow,
  updateWorkflowResult,
  updateWorkflowStep,
  updateWorkflowStepWithParams,
} from '@/lib/project-workflow/queries';
import type { IEEE485Result } from '@/lib/calculations/shared/types';

const mockGetWorkflow = vi.mocked(getProjectWorkflow);
const mockUpdateResult = vi.mocked(updateWorkflowResult);
const mockUpdateStep = vi.mocked(updateWorkflowStep);
const mockUpdateStepWithParams = vi.mocked(updateWorkflowStepWithParams);

const MOCK_DB = {} as Parameters<typeof executeSizingStep>[0];

function arrangeSizing(requirements: Record<string, unknown>): void {
  mockGetWorkflow.mockResolvedValue({
    id: 'wf-1',
    userId: 'user-1',
    projectType: 'substation',
    requirements: { systemVoltage: 48, continuousLoad: 100, backupDurationHours: 4, ...requirements },
    selectedBatteryId: 'bat-1',
    selectedBatterySource: 'catalog',
    workflowState: 'executing',
    steps: [{ step: 'sizing', status: 'pending' }],
    sizingResult: null,
    spatialResult: null,
    quoteRequestId: null,
    createdAt: 1000,
    updatedAt: 1000,
  });
  mockUpdateStep.mockResolvedValue([{ step: 'sizing', status: 'complete' }]);
  mockUpdateResult.mockResolvedValue(undefined);
  mockUpdateStepWithParams.mockResolvedValue([{ step: 'sizing', status: 'complete' }]);
}

/** Run the executor and return the JSON the engine result was stored as. */
async function runSizing(): Promise<IEEE485Result> {
  const result = await executeSizingStep(MOCK_DB, 'wf-1', 'user-1');
  expect(result.success).toBe(true);

  const storedCall = mockUpdateResult.mock.calls.at(-1);
  expect(storedCall).toBeDefined();
  return JSON.parse(storedCall![4] as string) as IEEE485Result;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('workflow lithium design margin (real engine)', () => {
  it('sizes a lithium workflow at the ADR-077 10 % default, reported as default', async () => {
    arrangeSizing({ chemistry: 'LiFePO4' });

    const stored = await runSizing();

    expect(stored.requiredCellCapacity).toBe(579);
    expect(stored.lithiumSizing?.factors.designMargin).toEqual({ value: 0.1, source: 'default' });

    const paramsCall = mockUpdateStepWithParams.mock.calls.at(-1);
    expect(paramsCall).toBeDefined();
    const inputParams = (paramsCall![5] as { input_params: Record<string, unknown> }).input_params;
    expect(inputParams.designMargin).toBe(1.1);
    expect(inputParams.designMarginSource).toBe('default');
  });

  it('uses a margin the requirements carry and reports it as entered', async () => {
    arrangeSizing({ chemistry: 'LiFePO4', designMargin: 1.2 });

    const stored = await runSizing();

    expect(stored.requiredCellCapacity).toBe(632);
    expect(stored.lithiumSizing?.factors.designMargin).toEqual({ value: 0.2, source: 'entered' });

    const paramsCall = mockUpdateStepWithParams.mock.calls.at(-1);
    expect(paramsCall).toBeDefined();
    const inputParams = (paramsCall![5] as { input_params: Record<string, unknown> }).input_params;
    expect(inputParams.designMargin).toBe(1.2);
    expect(inputParams.designMarginSource).toBe('entered');
  });

  it('sizes a VRLA workflow at 15 % with no lithium block (control, unchanged)', async () => {
    arrangeSizing({ chemistry: 'VRLA' });

    const stored = await runSizing();

    // Pre-fix run at 19ccb6704 reports 683 (the VRLA envelope caps Kt at 240 min
    // to 0.842, not the 0.974 table value the plan's hand derivation assumed).
    // The pre-fix run is authoritative for a control; this literal is that run.
    expect(stored.requiredCellCapacity).toBe(683);
    expect(stored.lithiumSizing).toBeUndefined();
  });

  it('sizes a NiCd workflow at 15 % with no lithium block (control, unchanged)', async () => {
    arrangeSizing({ chemistry: 'NiCd' });

    const stored = await runSizing();

    // Pre-fix run at 19ccb6704 reports 561 (100 A x 4 h / 0.985 x 1.2 x 1.15).
    // The pre-fix run is authoritative for a control; this literal is that run.
    expect(stored.requiredCellCapacity).toBe(561);
    expect(stored.lithiumSizing).toBeUndefined();
  });
});

/**
 * Tests for project workflow step executors (EBATT-049 Sprint 5).
 * Covers parameter mapping, duration parsing, chemistry mapping,
 * and step execution with mocked D1 + engines.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock server-only to allow imports in test environment
vi.mock('server-only', () => ({}));

// Mock the IEEE 485 engine
vi.mock('@/lib/calculations/server/engine-ieee485', () => ({
  calculateIEEE485BatterySize: vi.fn(),
}));

// Mock the spatial layout optimizer
vi.mock('@/lib/spatial/layout-optimizer', () => ({
  optimizeLayout: vi.fn(),
}));

// Mock the queries module
vi.mock('@/lib/project-workflow/queries', () => ({
  getProjectWorkflow: vi.fn(),
  updateWorkflowResult: vi.fn(),
  updateWorkflowStep: vi.fn(),
  updateWorkflowStepWithParams: vi.fn(),
}));

import {
  parseDurationToMinutes,
  mapChemistry,
  buildSizingParams,
  buildSpatialParams,
  executeSizingStep,
  executeSpatialStep,
} from '@/lib/project-workflow/step-executors';
import type { IEEE485Result } from '@/lib/calculations/shared/types';
import { calculateIEEE485BatterySize } from '@/lib/calculations/server/engine-ieee485';
import { NicadSizingInputError } from '@/lib/calculations/shared/nicad-method';
import { optimizeLayout } from '@/lib/spatial/layout-optimizer';
import { getProjectWorkflow, updateWorkflowResult, updateWorkflowStep, updateWorkflowStepWithParams } from '@/lib/project-workflow/queries';
// EBATT-564 (#1278): imported here, while vitest collects the file, instead of
// inside the 'tool wiring' cases, where each load ran against a 5 s case budget.
import { createWorkflowProjectTools } from '@/lib/ai/tools/workflow-project-tools';
import { TOOL_DISPLAY_NAMES } from '@/components/ai/ToolResultCard';

const mockCalcEngine = vi.mocked(calculateIEEE485BatterySize);
const mockOptimize = vi.mocked(optimizeLayout);
const mockGetWorkflow = vi.mocked(getProjectWorkflow);
const mockUpdateResult = vi.mocked(updateWorkflowResult);
const mockUpdateStep = vi.mocked(updateWorkflowStep);
const mockUpdateStepWithParams = vi.mocked(updateWorkflowStepWithParams);

/** Create a mock D1 database with configurable query results. */
function createMockDb(queryResult: Record<string, unknown> | null = null) {
  return {
    prepare: vi.fn().mockReturnValue({
      bind: vi.fn().mockReturnValue({
        first: vi.fn().mockResolvedValue(queryResult),
        run: vi.fn().mockResolvedValue(undefined),
      }),
    }),
  } as unknown as Parameters<typeof executeSizingStep>[0];
}

const MOCK_DB = createMockDb();

const MOCK_SIZING_RESULT: IEEE485Result = {
  uncorrectedCellSize: 350,
  temperatureFactor: 1.0,
  designMargin: 1.15,
  agingFactor: 1.25,
  requiredCellCapacity: 400,
  cellsInSeries: 60,
  stringCapacity: 400,
  // EBATT-428 Sprint 2: energyCapacity is a KILOWATT-hour field.
  // 400 Ah x 125 V (the happy path's requirements.systemVoltage) / 1000 = 50 kWh.
  // The prior value 48000 was a WATT-hour figure sitting in a kilowatt-hour field --
  // the same Wh-in-a-kWh-field confusion that Sprint 1 corrected for the 21660
  // fixture in compliance-cert-ieee485.test.ts. Keep this coherent with the
  // sibling fields above; an engine can never emit 48000 here.
  energyCapacity: 50,
  periods: [],
  worstCasePeriod: 1,
  maxCumulativeCellSize: 350,
  warnings: [],
  complianceNotes: [],
  totalDurationHours: 4,
  peakCurrent: 200,
  avgCurrent: 100,
  peakToAverageRatio: 2,
  worstCaseKt: 1.0,
  worstCaseKtPeriod: 1,
  effectiveEfficiency: 0.95,
  tempMarginAdjustment: 1.15,
  // EBATT-419: 4-hour case with no periods, so the sub-hour floor cannot bite.
  subHourFloorApplied: false,
};

beforeEach(() => {
  vi.clearAllMocks();
});

// ============== parseDurationToMinutes ==============

describe('parseDurationToMinutes', () => {
  it('parses milliseconds', () => {
    expect(parseDurationToMinutes('200ms')).toBeCloseTo(200 / 60000);
  });

  it('parses seconds', () => {
    expect(parseDurationToMinutes('30s')).toBeCloseTo(0.5);
  });

  it('parses seconds with "sec" suffix', () => {
    expect(parseDurationToMinutes('30sec')).toBeCloseTo(0.5);
  });

  it('parses minutes', () => {
    expect(parseDurationToMinutes('5min')).toBe(5);
  });

  it('parses hours', () => {
    expect(parseDurationToMinutes('2h')).toBe(120);
  });

  it('parses numeric input', () => {
    expect(parseDurationToMinutes(10)).toBe(10);
  });

  it('returns 0 for undefined', () => {
    expect(parseDurationToMinutes(undefined)).toBe(0);
  });

  it('returns 0 for unparseable string', () => {
    expect(parseDurationToMinutes('invalid')).toBe(0);
  });

  it('defaults to minutes for bare number string', () => {
    expect(parseDurationToMinutes('15')).toBe(15);
  });
});

// ============== mapChemistry ==============

describe('mapChemistry', () => {
  it('maps VRLA to vrla', () => {
    expect(mapChemistry('VRLA')).toBe('vrla');
  });

  it('maps LiFePO4 to lithium', () => {
    expect(mapChemistry('LiFePO4')).toBe('lithium');
  });

  it('maps NiCd to nicad', () => {
    expect(mapChemistry('NiCd')).toBe('nicad');
  });

  it('maps VLA to vla', () => {
    expect(mapChemistry('VLA')).toBe('vla');
  });

  it('maps AGM (fuzzy) to vrla', () => {
    expect(mapChemistry('AGM')).toBe('vrla');
  });

  it('maps flooded (fuzzy) to vla', () => {
    expect(mapChemistry('Flooded Lead-Acid')).toBe('vla');
  });

  it('maps lithium (fuzzy) to lithium', () => {
    expect(mapChemistry('Lithium Iron Phosphate')).toBe('lithium');
  });

  it('maps nickel (fuzzy) to nicad', () => {
    expect(mapChemistry('Nickel Cadmium')).toBe('nicad');
  });

  it('returns default for null', () => {
    expect(mapChemistry(null)).toBe('vrla');
  });

  it('returns default for unknown chemistry', () => {
    expect(mapChemistry('Unknown')).toBe('vrla');
  });
});

// ============== buildSizingParams ==============

describe('buildSizingParams', () => {
  it('builds params from complete requirements', () => {
    const result = buildSizingParams({
      systemVoltage: 125,
      chemistry: 'VRLA',
      temperature: 30,
      designMargin: 1.2,
      backupDurationHours: 8,
      continuousLoad: 150,
    });

    expect(result.systemVoltage).toBe(125);
    expect(result.batteryType).toBe('vrla');
    expect(result.temperature).toBe(30);
    expect(result.designMargin).toBe(1.2);
    expect(result.loads).toHaveLength(1);
    expect(result.loads[0].current).toBe(150);
    expect(result.loads[0].endTime).toBe(480); // 8h * 60
    expect(result.loads[0].description).toBe('Continuous DC load');
  });

  it('uses defaults when fields are missing', () => {
    const result = buildSizingParams({});

    expect(result.systemVoltage).toBe(125);
    expect(result.batteryType).toBe('vrla');
    expect(result.temperature).toBe(25);
    expect(result.designMargin).toBe(1.15);
    expect(result.loads).toHaveLength(1);
    expect(result.loads[0].current).toBe(100);
    expect(result.loads[0].endTime).toBe(240); // 4h default
  });

  // ---- EBATT-BUGFIX-3050: per-chemistry design margin (ADR-077 / OD-52 b) ----

  it('uses the ADR-077 10 % default for lithium and reports it as default', () => {
    const result = buildSizingParams({ chemistry: 'LiFePO4' });

    expect(result.batteryType).toBe('lithium');
    expect(result.designMargin).toBe(1.1);
    expect(result.designMarginSource).toBe('default');
  });

  it('uses a design margin the requirements carry and reports it as entered', () => {
    const result = buildSizingParams({ chemistry: 'LiFePO4', designMargin: 1.2 });

    expect(result.designMargin).toBe(1.2);
    expect(result.designMarginSource).toBe('entered');

    const lfp = buildSizingParams({ chemistry: 'LFP', designMargin: 1.2 });
    expect(lfp.designMargin).toBe(1.2);
    expect(lfp.designMarginSource).toBe('entered');
  });

  it('keeps 15 % for VRLA, VLA and NiCd and reports the default', () => {
    for (const chemistry of ['VRLA', 'VLA', 'NiCd']) {
      const result = buildSizingParams({ chemistry });
      expect(result.designMargin).toBe(1.15);
      expect(result.designMarginSource).toBe('default');
    }
  });

  it('treats an explicit null margin as absent', () => {
    const result = buildSizingParams({ chemistry: 'LiFePO4', designMargin: null });

    expect(result.designMargin).toBe(1.1);
    expect(result.designMarginSource).toBe('default');
  });

  it('includes momentary loads', () => {
    const result = buildSizingParams({
      systemVoltage: 125,
      continuousLoad: 50,
      backupDurationHours: 4,
      momentaryLoads: [
        { current: 200, duration: '200ms', description: 'Breaker trip' },
        { current: 500, duration: '1s', description: 'Motor start' },
      ],
    });

    expect(result.loads).toHaveLength(3);
    expect(result.loads[0].description).toBe('Continuous DC load');
    expect(result.loads[1].current).toBe(200);
    expect(result.loads[1].description).toBe('Breaker trip');
    expect(result.loads[2].current).toBe(500);
    expect(result.loads[2].description).toBe('Motor start');
  });

  it('skips momentary loads with zero current', () => {
    const result = buildSizingParams({
      momentaryLoads: [{ current: 0, duration: '1s' }],
    });

    expect(result.loads).toHaveLength(1); // only continuous
  });

  it('reads dcVoltage as fallback for systemVoltage', () => {
    const result = buildSizingParams({ dcVoltage: 250 });
    expect(result.systemVoltage).toBe(250);
  });

  it('reads ambientTemperature as fallback', () => {
    const result = buildSizingParams({ ambientTemperature: 40 });
    expect(result.temperature).toBe(40);
  });

  it('calculates load power from current and voltage', () => {
    const result = buildSizingParams({
      systemVoltage: 125,
      continuousLoad: 100,
    });

    expect(result.loads[0].power).toBeCloseTo(12.5); // 100 * 125 / 1000
  });
});

// ============== buildSpatialParams ==============

describe('buildSpatialParams', () => {
  it('builds params with complete room dimensions', () => {
    const result = buildSpatialParams(
      {
        systemVoltage: 125,
        roomDimensions: { length: 10, width: 8, height: 4 },
      },
      MOCK_SIZING_RESULT,
      { width_mm: 800, depth_mm: 600, height_mm: 2000 },
    );

    expect(result.room.length).toBe(10);
    expect(result.room.width).toBe(8);
    expect(result.room.height).toBe(4);
    expect(result.batteryWidth).toBeCloseTo(0.8);
    expect(result.batteryDepth).toBeCloseTo(0.6);
    expect(result.batteryHeight).toBeCloseTo(2.0);
    expect(result.batteryCount).toBe(60);
    expect(result.systemVoltage).toBe(125);
  });

  it('uses fallback room dimensions when not provided', () => {
    const result = buildSpatialParams(
      { systemVoltage: 125 },
      MOCK_SIZING_RESULT,
      null,
    );

    expect(result.room.length).toBe(6);
    expect(result.room.width).toBe(4);
    expect(result.room.height).toBe(3);
  });

  it('uses default rack dimensions when battery dimensions null', () => {
    const result = buildSpatialParams(
      { systemVoltage: 125 },
      MOCK_SIZING_RESULT,
      null,
    );

    expect(result.batteryWidth).toBeCloseTo(0.6);
    expect(result.batteryDepth).toBeCloseTo(0.4);
    expect(result.batteryHeight).toBeCloseTo(1.8);
  });

  it('uses default rack dimensions for null fields', () => {
    const result = buildSpatialParams(
      { systemVoltage: 125 },
      MOCK_SIZING_RESULT,
      { width_mm: null, depth_mm: null, height_mm: null },
    );

    expect(result.batteryWidth).toBeCloseTo(0.6);
    expect(result.batteryDepth).toBeCloseTo(0.4);
    expect(result.batteryHeight).toBeCloseTo(1.8);
  });

  it('derives battery count from sizing result cellsInSeries', () => {
    const result = buildSpatialParams(
      { systemVoltage: 125 },
      { ...MOCK_SIZING_RESULT, cellsInSeries: 30 },
      null,
    );

    expect(result.batteryCount).toBe(30);
  });
});

// ============== executeSizingStep ==============

describe('executeSizingStep', () => {
  it('happy path: stores result and updates step', async () => {
    mockGetWorkflow.mockResolvedValue({
      id: 'wf-1',
      userId: 'user-1',
      projectType: 'substation',
      requirements: { systemVoltage: 125, chemistry: 'VRLA', backupDurationHours: 4, continuousLoad: 100 },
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

    mockCalcEngine.mockReturnValue(MOCK_SIZING_RESULT);
    mockUpdateStepWithParams.mockResolvedValue([{ step: 'sizing', status: 'complete' }]);
    mockUpdateResult.mockResolvedValue(undefined);

    const result = await executeSizingStep(MOCK_DB, 'wf-1', 'user-1');

    expect(result.success).toBe(true);
    expect(result.step).toBe('sizing');
    expect(result.summary).toContain('125V');
    expect(result.summary).toContain('400Ah');
    expect(result.summary).toContain('60 cells');

    expect(mockUpdateStep).toHaveBeenCalledWith(MOCK_DB, 'wf-1', 'user-1', 'sizing', 'running');
    expect(mockUpdateResult).toHaveBeenCalledWith(
      MOCK_DB, 'wf-1', 'user-1', 'sizing_result_json', expect.any(String),
    );
    expect(mockUpdateStepWithParams).toHaveBeenCalledWith(
      MOCK_DB, 'wf-1', 'user-1', 'sizing', 'complete', expect.objectContaining({
        resultSummary: expect.stringContaining('400Ah'),
      }),
    );
  });

  it('surfaces a NicadSizingInputError as a failed sizing step', async () => {
    // EBATT-964 Sprint 5: the workflow step passes no plate type, so the engine
    // defaults to "unknown"; a refusal must reach the user as the failure text.
    mockGetWorkflow.mockResolvedValue({
      id: 'wf-1',
      userId: 'user-1',
      projectType: 'substation',
      requirements: { systemVoltage: 125, chemistry: 'NiCd', backupDurationHours: 4, continuousLoad: 100 },
      selectedBatteryId: null,
      selectedBatterySource: null,
      workflowState: 'executing',
      steps: [{ step: 'sizing', status: 'pending' }],
      sizingResult: null,
      spatialResult: null,
      quoteRequestId: null,
      createdAt: 1000,
      updatedAt: 1000,
    });
    mockCalcEngine.mockImplementation(() => {
      throw new NicadSizingInputError(
        "No published temperature derating is held for sintered plate NiCd cells; below 20 °C use the battery manufacturer's own data.",
      );
    });
    mockUpdateStep.mockResolvedValue([]);

    const result = await executeSizingStep(MOCK_DB, 'wf-1', 'user-1');

    expect(result.success).toBe(false);
    expect(result.error).toContain('sintered plate');
    expect(mockUpdateStep).toHaveBeenCalledWith(
      MOCK_DB, 'wf-1', 'user-1', 'sizing', 'failed', expect.stringContaining('sintered plate'),
    );
    expect(mockCalcEngine.mock.calls.at(-1)![11]).toBeUndefined();
  });

  it('returns error when workflow not found', async () => {
    mockGetWorkflow.mockResolvedValue(null);

    const result = await executeSizingStep(MOCK_DB, 'wf-missing', 'user-1');

    expect(result.success).toBe(false);
    expect(result.error).toBe('Workflow not found');
    expect(mockCalcEngine).not.toHaveBeenCalled();
  });

  it('returns error when no requirements', async () => {
    mockGetWorkflow.mockResolvedValue({
      id: 'wf-1',
      userId: 'user-1',
      projectType: null,
      requirements: null,
      selectedBatteryId: null,
      selectedBatterySource: null,
      workflowState: 'executing',
      steps: [],
      sizingResult: null,
      spatialResult: null,
      quoteRequestId: null,
      createdAt: 1000,
      updatedAt: 1000,
    });

    const result = await executeSizingStep(MOCK_DB, 'wf-1', 'user-1');

    expect(result.success).toBe(false);
    expect(result.error).toBe('No requirements in workflow');
  });

  it('handles engine returning null', async () => {
    mockGetWorkflow.mockResolvedValue({
      id: 'wf-1',
      userId: 'user-1',
      projectType: null,
      requirements: { systemVoltage: 125 },
      selectedBatteryId: null,
      selectedBatterySource: null,
      workflowState: 'executing',
      steps: [{ step: 'sizing', status: 'pending' }],
      sizingResult: null,
      spatialResult: null,
      quoteRequestId: null,
      createdAt: 1000,
      updatedAt: 1000,
    });

    mockCalcEngine.mockReturnValue(null);
    mockUpdateStep.mockResolvedValue([{ step: 'sizing', status: 'failed' }]);

    const result = await executeSizingStep(MOCK_DB, 'wf-1', 'user-1');

    expect(result.success).toBe(false);
    expect(result.error).toContain('no result');
    expect(mockUpdateStep).toHaveBeenCalledWith(
      MOCK_DB, 'wf-1', 'user-1', 'sizing', 'failed', expect.any(String),
    );
  });

  it('handles engine throwing error', async () => {
    mockGetWorkflow.mockResolvedValue({
      id: 'wf-1',
      userId: 'user-1',
      projectType: null,
      requirements: { systemVoltage: 125 },
      selectedBatteryId: null,
      selectedBatterySource: null,
      workflowState: 'executing',
      steps: [{ step: 'sizing', status: 'pending' }],
      sizingResult: null,
      spatialResult: null,
      quoteRequestId: null,
      createdAt: 1000,
      updatedAt: 1000,
    });

    mockCalcEngine.mockImplementation(() => { throw new Error('Battery type not found'); });
    mockUpdateStep.mockResolvedValue([{ step: 'sizing', status: 'failed' }]);

    const result = await executeSizingStep(MOCK_DB, 'wf-1', 'user-1');

    expect(result.success).toBe(false);
    expect(result.error).toBe('Battery type not found');
    expect(mockUpdateStep).toHaveBeenCalledWith(
      MOCK_DB, 'wf-1', 'user-1', 'sizing', 'failed', 'Battery type not found',
    );
  });

  // ---- EBATT-428 Sprint 2: the sizing summary states energy in kWh, not Wh (#746) ----
  // These four tests EXTEND the five above rather than replace them. The five are left
  // byte-identical on purpose: they pin the V / Ah / cells terms, so they stay green
  // only if this sprint's edit touched the energy term alone.

  /** Arrange the happy path for executeSizingStep with an overridable voltage + engine result. */
  function arrangeSizing(systemVoltage: number, engineResult: IEEE485Result): void {
    mockGetWorkflow.mockResolvedValue({
      id: 'wf-1',
      userId: 'user-1',
      projectType: 'substation',
      requirements: { systemVoltage, chemistry: 'VRLA', backupDurationHours: 4, continuousLoad: 100 },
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
    mockCalcEngine.mockReturnValue(engineResult);
    mockUpdateStepWithParams.mockResolvedValue([{ step: 'sizing', status: 'complete' }]);
    mockUpdateResult.mockResolvedValue(undefined);
  }

  it('summary states energy in kWh at one decimal place', async () => {
    arrangeSizing(125, MOCK_SIZING_RESULT);

    const result = await executeSizingStep(MOCK_DB, 'wf-1', 'user-1');

    expect(result.success).toBe(true);
    expect(result.summary).toMatch(/^\d+V, \d+Ah, \d+ cells, \d+\.\d+kWh$/);
    expect(result.summary).toBe('125V, 400Ah, 60 cells, 50.0kWh');
  });

  // The pinned production case from #746. Since #709 the engine derives
  // energyCapacity from the ceiled capacity: 120 x 48 / 1000 = 5.76 -> 5.8,
  // pinned by src/__tests__/calculations/ieee485-characterization.test.ts
  // ("reports energyCapacity from the ceiled capacity"). The summary therefore
  // reads 5.8kWh, not 6Wh.
  it('renders the pinned production case as 5.8kWh, not 6Wh', async () => {
    arrangeSizing(48, {
      ...MOCK_SIZING_RESULT,
      requiredCellCapacity: 120,
      stringCapacity: 120,
      cellsInSeries: 24,
      energyCapacity: 5.8,
    });

    const result = await executeSizingStep(MOCK_DB, 'wf-1', 'user-1');

    expect(result.summary).toBe('48V, 120Ah, 24 cells, 5.8kWh');
  });

  it('summary never labels energy in watt-hours', async () => {
    arrangeSizing(125, MOCK_SIZING_RESULT);

    const result = await executeSizingStep(MOCK_DB, 'wf-1', 'user-1');

    // Shape first, absence second: a bare not.toMatch would pass vacuously if the step
    // failed and summary were undefined.
    expect(result.summary).toMatch(/^\d+V, \d+Ah, \d+ cells, \d+\.\d+kWh$/);
    expect(result.summary).not.toMatch(/\d\s*Wh\b/);
  });

  it('persists the identical summary to both step sinks and the return value', async () => {
    arrangeSizing(125, MOCK_SIZING_RESULT);

    const result = await executeSizingStep(MOCK_DB, 'wf-1', 'user-1');

    // updateWorkflowStep is called twice -- 'running' (5 args) then 'complete' (6) -- and it
    // takes resultSummary as its 6th POSITIONAL argument, so pin the 'complete' invocation.
    const completeCall = mockUpdateStep.mock.calls.find((c) => c[4] === 'complete');
    expect(completeCall).toBeDefined();
    expect(completeCall?.[5]).toBe(result.summary);
    expect(mockUpdateStepWithParams).toHaveBeenCalledWith(
      MOCK_DB, 'wf-1', 'user-1', 'sizing', 'complete',
      expect.objectContaining({ resultSummary: result.summary }),
    );
  });

  // ---- EBATT-BUGFIX-3050: the factor source travels with lithium only ----

  /** Arrange executeSizingStep for one chemistry with the standard 48 V fixture. */
  function arrangeChemistrySizing(
    chemistry: string,
    extraRequirements: Record<string, unknown> = {},
  ): void {
    mockGetWorkflow.mockResolvedValue({
      id: 'wf-1',
      userId: 'user-1',
      projectType: 'substation',
      requirements: {
        chemistry,
        systemVoltage: 48,
        continuousLoad: 100,
        backupDurationHours: 4,
        ...extraRequirements,
      },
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
    mockCalcEngine.mockReturnValue(MOCK_SIZING_RESULT);
    mockUpdateStepWithParams.mockResolvedValue([{ step: 'sizing', status: 'complete' }]);
    mockUpdateResult.mockResolvedValue(undefined);
  }

  it('passes the resolved lithium margin and its default source to the engine', async () => {
    arrangeChemistrySizing('LiFePO4');

    await executeSizingStep(MOCK_DB, 'wf-1', 'user-1');

    const args = mockCalcEngine.mock.calls.at(-1)!;
    expect(args[3]).toBe(1.1);
    expect(args[4]).toBe(48);
    expect(args[10]).toEqual({ designMarginSource: 'default' });
  });

  it('passes an entered lithium margin through as entered', async () => {
    arrangeChemistrySizing('LiFePO4', { designMargin: 1.2 });

    await executeSizingStep(MOCK_DB, 'wf-1', 'user-1');

    const args = mockCalcEngine.mock.calls.at(-1)!;
    expect(args[3]).toBe(1.2);
    expect(args[10]).toEqual({ designMarginSource: 'entered' });
  });

  it('keeps the five-argument engine call for VRLA and NiCd', async () => {
    arrangeChemistrySizing('VRLA');
    await executeSizingStep(MOCK_DB, 'wf-1', 'user-1');
    const vrlaArgs = mockCalcEngine.mock.calls.at(-1)!;
    expect(vrlaArgs).toHaveLength(5);
    expect(vrlaArgs[3]).toBe(1.15);
    expect(vrlaArgs[10]).toBeUndefined();

    arrangeChemistrySizing('NiCd');
    await executeSizingStep(MOCK_DB, 'wf-1', 'user-1');
    const nicdArgs = mockCalcEngine.mock.calls.at(-1)!;
    expect(nicdArgs).toHaveLength(5);
    expect(nicdArgs[3]).toBe(1.15);
    expect(nicdArgs[10]).toBeUndefined();
  });
});

// ============== executeSpatialStep ==============

describe('executeSpatialStep', () => {
  it('happy path: reads sizing result and stores spatial result', async () => {
    const spatialDb = createMockDb({ length_mm: 600, width_mm: 800, height_mm: 2000 });

    mockGetWorkflow.mockResolvedValue({
      id: 'wf-1',
      userId: 'user-1',
      projectType: 'substation',
      requirements: { systemVoltage: 125, roomDimensions: { length: 8, width: 6, height: 3 } },
      selectedBatteryId: 'bat-1',
      selectedBatterySource: 'catalog',
      workflowState: 'executing',
      steps: [
        { step: 'sizing', status: 'complete' },
        { step: 'spatial', status: 'pending' },
      ],
      sizingResult: MOCK_SIZING_RESULT as unknown as Record<string, unknown>,
      spatialResult: null,
      quoteRequestId: null,
      createdAt: 1000,
      updatedAt: 1000,
    });

    mockOptimize.mockReturnValue({
      candidates: [{
        id: 'layout-1',
        arrangement: 'LINEAR',
        positions: [],
        rackCount: 10,
        requestedCount: 10,
        batteriesPerRow: 5,
        scores: { spaceUtilization: 0.6, accessibility: 0.8, compliance: 1.0, composite: 0.78 },
        effectiveRackWidth: 0.6,
        effectiveRackDepth: 0.4,
        violations: [],
        isValid: true,
      }],
      roomAnalysis: {} as ReturnType<typeof optimizeLayout>['roomAnalysis'],
      bestCandidate: {
        id: 'layout-1',
        arrangement: 'LINEAR',
        positions: [],
        rackCount: 10,
        requestedCount: 10,
        batteriesPerRow: 5,
        scores: { spaceUtilization: 0.6, accessibility: 0.8, compliance: 1.0, composite: 0.78 },
        effectiveRackWidth: 0.6,
        effectiveRackDepth: 0.4,
        violations: [],
        isValid: true,
      },
    });

    mockUpdateStepWithParams.mockResolvedValue([{ step: 'spatial', status: 'complete' }]);
    mockUpdateResult.mockResolvedValue(undefined);

    const result = await executeSpatialStep(spatialDb, 'wf-1', 'user-1');

    expect(result.success).toBe(true);
    expect(result.step).toBe('spatial');
    expect(result.summary).toContain('10 racks');
    expect(result.summary).toContain('LINEAR');
    expect(result.summary).toContain('pass');

    expect(mockUpdateResult).toHaveBeenCalledWith(
      spatialDb, 'wf-1', 'user-1', 'spatial_result_json', expect.any(String),
    );
    expect(mockUpdateStepWithParams).toHaveBeenCalledWith(
      spatialDb, 'wf-1', 'user-1', 'spatial', 'complete', expect.objectContaining({
        resultSummary: expect.stringContaining('10 racks'),
      }),
    );
  });

  it('returns error when sizing step not complete', async () => {
    mockGetWorkflow.mockResolvedValue({
      id: 'wf-1',
      userId: 'user-1',
      projectType: null,
      requirements: { systemVoltage: 125 },
      selectedBatteryId: null,
      selectedBatterySource: null,
      workflowState: 'executing',
      steps: [{ step: 'sizing', status: 'pending' }],
      sizingResult: null,
      spatialResult: null,
      quoteRequestId: null,
      createdAt: 1000,
      updatedAt: 1000,
    });

    const result = await executeSpatialStep(MOCK_DB, 'wf-1', 'user-1');

    expect(result.success).toBe(false);
    expect(result.error).toContain('Sizing step must complete');
    expect(mockOptimize).not.toHaveBeenCalled();
  });

  it('returns error when workflow not found', async () => {
    mockGetWorkflow.mockResolvedValue(null);

    const result = await executeSpatialStep(MOCK_DB, 'wf-missing', 'user-1');

    expect(result.success).toBe(false);
    expect(result.error).toBe('Workflow not found');
  });

  it('handles optimizer failure gracefully', async () => {
    mockGetWorkflow.mockResolvedValue({
      id: 'wf-1',
      userId: 'user-1',
      projectType: null,
      requirements: { systemVoltage: 125 },
      selectedBatteryId: null,
      selectedBatterySource: null,
      workflowState: 'executing',
      steps: [{ step: 'spatial', status: 'pending' }],
      sizingResult: MOCK_SIZING_RESULT as unknown as Record<string, unknown>,
      spatialResult: null,
      quoteRequestId: null,
      createdAt: 1000,
      updatedAt: 1000,
    });

    mockOptimize.mockImplementation(() => { throw new Error('Room too small'); });
    mockUpdateStep.mockResolvedValue([{ step: 'spatial', status: 'failed' }]);

    const result = await executeSpatialStep(MOCK_DB, 'wf-1', 'user-1');

    expect(result.success).toBe(false);
    expect(result.error).toBe('Room too small');
    expect(mockUpdateStep).toHaveBeenCalledWith(
      MOCK_DB, 'wf-1', 'user-1', 'spatial', 'failed', 'Room too small',
    );
  });
});

// ============== Tool wiring ==============

describe('tool wiring', () => {
  it('workflow-project-tools exports executeWorkflowSizing', async () => {
    const tools = createWorkflowProjectTools({ DB: MOCK_DB } as Parameters<typeof createWorkflowProjectTools>[0], 'user-1');
    expect(tools.executeWorkflowSizing).toBeDefined();
    expect(tools.executeWorkflowSizing.description).toContain('IEEE 485');
  });

  it('workflow-project-tools exports executeWorkflowSpatial', async () => {
    const tools = createWorkflowProjectTools({ DB: MOCK_DB } as Parameters<typeof createWorkflowProjectTools>[0], 'user-1');
    expect(tools.executeWorkflowSpatial).toBeDefined();
    expect(tools.executeWorkflowSpatial.description).toContain('spatial');
  });

  it('ToolResultCard has display names for new tools', async () => {
    expect(TOOL_DISPLAY_NAMES['executeWorkflowSizing']).toBe('Running IEEE 485 sizing step');
    expect(TOOL_DISPLAY_NAMES['executeWorkflowSpatial']).toBe('Running spatial layout step');
  });
});

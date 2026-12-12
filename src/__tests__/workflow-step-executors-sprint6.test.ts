/**
 * Tests for project workflow step executors — Sprint 6 additions.
 * Covers floor plan, SLD, 3D, and RFQ step executors + buildRfqParams + mapChemistryToQuote.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock server-only to allow imports in test environment
vi.mock('server-only', () => ({}));

// Mock the IEEE 485 engine (imported by step-executors.ts)
vi.mock('@/lib/calculations/server/engine-ieee485', () => ({
  calculateIEEE485BatterySize: vi.fn(),
}));

// Mock the spatial layout optimizer (imported by step-executors.ts)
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

// Mock the quote queries module
vi.mock('@/lib/quotes/queries', () => ({
  createQuoteRequest: vi.fn(),
}));

import {
  mapChemistryToQuote,
  buildRfqParams,
  executeFloorPlanStep,
  executeSldStep,
  execute3dStep,
  executeRfqStep,
} from '@/lib/project-workflow/step-executors';
import { getProjectWorkflow, updateWorkflowResult, updateWorkflowStep, updateWorkflowStepWithParams } from '@/lib/project-workflow/queries';
import { createQuoteRequest } from '@/lib/quotes/queries';
import type { ProjectWorkflow } from '@/lib/project-workflow/schemas';
// EBATT-564 (#1278): imported here, while vitest collects the file, instead of
// inside the wiring, prompt and display-name cases' 5 s budgets.
import { createWorkflowProjectTools } from '@/lib/ai/tools/workflow-project-tools';
import { BATTERY_ASSISTANT_PROMPT } from '@/lib/ai/system-prompts';
import { TOOL_DISPLAY_NAMES } from '@/components/ai/ToolResultCard';

const mockGetWorkflow = vi.mocked(getProjectWorkflow);
const mockUpdateResult = vi.mocked(updateWorkflowResult);
const mockUpdateStep = vi.mocked(updateWorkflowStep);
const mockUpdateStepWithParams = vi.mocked(updateWorkflowStepWithParams);
const mockCreateQuote = vi.mocked(createQuoteRequest);

/** Create a mock D1 database. */
function createMockDb() {
  return {
    prepare: vi.fn().mockReturnValue({
      bind: vi.fn().mockReturnValue({
        first: vi.fn().mockResolvedValue(null),
        run: vi.fn().mockResolvedValue(undefined),
      }),
    }),
  } as unknown as Parameters<typeof executeFloorPlanStep>[0];
}

const MOCK_DB = createMockDb();

/** Create a base mock workflow with configurable overrides. */
function mockWorkflow(overrides: Partial<ProjectWorkflow> = {}): ProjectWorkflow {
  return {
    id: 'wf-test-123',
    userId: 'user-123',
    projectType: 'substation',
    requirements: {
      systemVoltage: 125,
      chemistry: 'VRLA',
      capacityAh: 400,
      backupDurationHours: 8,
      projectType: 'substation',
      roomDimensions: { length: 8, width: 5 },
    },
    selectedBatteryId: 'bat-1',
    selectedBatterySource: 'catalog',
    workflowState: 'executing',
    steps: [
      { step: 'sizing', status: 'complete', resultSummary: '125V, 400Ah' },
      { step: 'spatial', status: 'complete', resultSummary: '4 racks' },
      { step: 'floor_plan', status: 'pending' },
      { step: 'sld', status: 'pending' },
      { step: '3d', status: 'pending' },
      { step: 'rfq', status: 'pending' },
    ],
    sizingResult: {
      systemVoltage: 125,
      requiredCellCapacity: 400,
      cellsInSeries: 60,
      energyCapacity: 50000,
      nominalVoltage: 125,
    },
    spatialResult: {
      bestCandidate: {
        rackCount: 4,
        arrangement: 'double-row',
        isValid: true,
        scores: { compliance: 1, efficiency: 0.85, accessibility: 0.9 },
      },
      candidates: [{ rackCount: 4 }],
    },
    quoteRequestId: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

// ============================================================
// mapChemistryToQuote
// ============================================================
describe('mapChemistryToQuote', () => {
  it('maps VRLA variants to VRLA', () => {
    expect(mapChemistryToQuote('VRLA')).toBe('VRLA');
    expect(mapChemistryToQuote('vrla')).toBe('VRLA');
    expect(mapChemistryToQuote('AGM')).toBe('VRLA');
    expect(mapChemistryToQuote('GEL')).toBe('VRLA');
  });

  it('maps VLA variants to VLA', () => {
    expect(mapChemistryToQuote('VLA')).toBe('VLA');
    expect(mapChemistryToQuote('flooded')).toBe('VLA');
    expect(mapChemistryToQuote('WET')).toBe('VLA');
  });

  it('maps lithium variants to LiFePO4', () => {
    expect(mapChemistryToQuote('LiFePO4')).toBe('LiFePO4');
    expect(mapChemistryToQuote('lithium')).toBe('LiFePO4');
    expect(mapChemistryToQuote('LFP')).toBe('LiFePO4');
  });

  it('maps nickel variants to NiCd', () => {
    expect(mapChemistryToQuote('NiCd')).toBe('NiCd');
    expect(mapChemistryToQuote('NICAD')).toBe('NiCd');
    expect(mapChemistryToQuote('nickel-cadmium')).toBe('NiCd');
  });

  it('returns null for unknown or empty chemistry', () => {
    expect(mapChemistryToQuote(null)).toBeNull();
    expect(mapChemistryToQuote(undefined)).toBeNull();
    expect(mapChemistryToQuote('unknown_chemistry')).toBeNull();
  });
});

// ============================================================
// buildRfqParams
// ============================================================
describe('buildRfqParams', () => {
  it('builds correct RFQ params from requirements and sizing result', () => {
    const requirements = {
      systemVoltage: 125,
      chemistry: 'VRLA',
      capacityAh: 400,
      projectType: 'substation',
      quantity: 2,
    };
    const sizingResult = { requiredCellCapacity: 380 };

    const result = buildRfqParams(requirements, sizingResult);

    expect(result.sourceType).toBe('ai_design');
    expect(result.chemistry).toBe('VRLA');
    expect(result.systemVoltage).toBe(125);
    expect(result.minCapacityAh).toBe(380);
    expect(result.quantity).toBe(2);
    expect(result.applicationType).toBe('substation');
    expect(result.title).toContain('125V');
    expect(result.title).toContain('VRLA');
    expect(result.title).toContain('380Ah');
  });

  it('uses requirements capacityAh when sizing result is null', () => {
    const requirements = { capacityAh: 500, chemistry: 'LiFePO4' };
    const result = buildRfqParams(requirements, null);

    expect(result.minCapacityAh).toBe(500);
    expect(result.chemistry).toBe('LiFePO4');
  });

  it('defaults to "any" chemistry when unmappable', () => {
    const result = buildRfqParams({ chemistry: 'exotic_chem' }, null);
    expect(result.chemistry).toBe('any');
  });

  it('parses sourceDataJson as ai_design format', () => {
    const requirements = { systemVoltage: 48, chemistry: 'VRLA' };
    const result = buildRfqParams(requirements, null);
    const sourceData = JSON.parse(result.sourceDataJson ?? '{}');

    expect(sourceData.calculationType).toBe('ai_design');
    expect(sourceData.extractedRequirements).toEqual(requirements);
    expect(sourceData.conversationSummary).toContain('AI-guided');
  });

  it('handles missing fields gracefully', () => {
    const result = buildRfqParams({}, null);

    expect(result.title).toBe('battery system');
    expect(result.sourceType).toBe('ai_design');
    expect(result.chemistry).toBe('any');
    expect(result.systemVoltage).toBeNull();
    expect(result.minCapacityAh).toBeNull();
    expect(result.quantity).toBe(1);
    expect(result.applicationType).toBeNull();
  });
});

// ============================================================
// executeFloorPlanStep
// ============================================================
describe('executeFloorPlanStep', () => {
  it('succeeds when spatial result exists', async () => {
    mockGetWorkflow.mockResolvedValue(mockWorkflow());

    const result = await executeFloorPlanStep(MOCK_DB, 'wf-test-123', 'user-123');

    expect(result.success).toBe(true);
    expect(result.step).toBe('floor_plan');
    expect(result.summary).toContain('4 racks');
    expect(result.summary).toContain('double-row');
    expect(result.summary).toContain('8x5m');
    expect(mockUpdateStepWithParams).toHaveBeenCalledWith(
      MOCK_DB, 'wf-test-123', 'user-123', 'floor_plan', 'complete', expect.objectContaining({
        resultSummary: expect.any(String),
      }),
    );
  });

  it('fails when spatial result is missing', async () => {
    mockGetWorkflow.mockResolvedValue(mockWorkflow({ spatialResult: null }));

    const result = await executeFloorPlanStep(MOCK_DB, 'wf-test-123', 'user-123');

    expect(result.success).toBe(false);
    expect(result.error).toContain('Spatial step must complete');
  });

  it('fails when workflow not found', async () => {
    mockGetWorkflow.mockResolvedValue(null);

    const result = await executeFloorPlanStep(MOCK_DB, 'wf-missing', 'user-123');

    expect(result.success).toBe(false);
    expect(result.error).toBe('Workflow not found');
  });

  it('uses default room dimensions when not specified', async () => {
    mockGetWorkflow.mockResolvedValue(mockWorkflow({
      requirements: { systemVoltage: 125 },
    }));

    const result = await executeFloorPlanStep(MOCK_DB, 'wf-test-123', 'user-123');

    expect(result.success).toBe(true);
    expect(result.summary).toContain('6x4m');
  });
});

// ============================================================
// executeSldStep
// ============================================================
describe('executeSldStep', () => {
  it('succeeds when sizing result exists', async () => {
    mockGetWorkflow.mockResolvedValue(mockWorkflow());

    const result = await executeSldStep(MOCK_DB, 'wf-test-123', 'user-123');

    expect(result.success).toBe(true);
    expect(result.step).toBe('sld');
    expect(result.summary).toContain('125V');
    expect(result.summary).toContain('60 cells');
    expect(result.summary).toContain('VRLA');
    expect(mockUpdateStepWithParams).toHaveBeenCalledWith(
      MOCK_DB, 'wf-test-123', 'user-123', 'sld', 'complete', expect.objectContaining({
        resultSummary: expect.any(String),
      }),
    );
  });

  it('fails when sizing result is missing', async () => {
    mockGetWorkflow.mockResolvedValue(mockWorkflow({ sizingResult: null }));

    const result = await executeSldStep(MOCK_DB, 'wf-test-123', 'user-123');

    expect(result.success).toBe(false);
    expect(result.error).toContain('Sizing step must complete');
  });

  it('fails when workflow not found', async () => {
    mockGetWorkflow.mockResolvedValue(null);

    const result = await executeSldStep(MOCK_DB, 'wf-missing', 'user-123');

    expect(result.success).toBe(false);
    expect(result.error).toBe('Workflow not found');
  });
});

// ============================================================
// execute3dStep
// ============================================================
describe('execute3dStep', () => {
  it('succeeds when spatial result exists', async () => {
    mockGetWorkflow.mockResolvedValue(mockWorkflow());

    const result = await execute3dStep(MOCK_DB, 'wf-test-123', 'user-123');

    expect(result.success).toBe(true);
    expect(result.step).toBe('3d');
    expect(result.summary).toContain('4 racks');
    expect(mockUpdateStepWithParams).toHaveBeenCalledWith(
      MOCK_DB, 'wf-test-123', 'user-123', '3d', 'complete', expect.objectContaining({
        resultSummary: expect.any(String),
      }),
    );
  });

  it('fails when spatial result is missing', async () => {
    mockGetWorkflow.mockResolvedValue(mockWorkflow({ spatialResult: null }));

    const result = await execute3dStep(MOCK_DB, 'wf-test-123', 'user-123');

    expect(result.success).toBe(false);
    expect(result.error).toContain('Spatial step must complete');
  });

  it('fails when workflow not found', async () => {
    mockGetWorkflow.mockResolvedValue(null);

    const result = await execute3dStep(MOCK_DB, 'wf-missing', 'user-123');

    expect(result.success).toBe(false);
    expect(result.error).toBe('Workflow not found');
  });
});

// ============================================================
// executeRfqStep
// ============================================================
describe('executeRfqStep', () => {
  it('creates draft quote and stores quote_request_id on success', async () => {
    const wf = mockWorkflow();
    mockGetWorkflow.mockResolvedValue(wf);
    mockCreateQuote.mockResolvedValue({
      id: 'quote-abc-123',
      userId: 'user-123',
      buyerName: null,
      buyerCompany: null,
      title: '125V VRLA 380Ah substation',
      sourceType: 'ai_design',
      sourceDataJson: '{}',
      chemistry: 'VRLA',
      systemVoltage: 125,
      minCapacityAh: 400,
      quantity: 1,
      cellsPerString: null,
      applicationType: 'substation',
      deliveryRegion: null,
      deliveryCountry: null,
      deliveryCity: null,
      requiredByDate: null,
      urgency: 'standard',
      requirementsText: null,
      designConstraintsJson: null,
      status: 'draft',
      expiresAt: null,
      responseCount: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      acceptedResponseId: null,
      acceptedAt: null,
      sentAt: null,
      projectId: null,
      orgId: null,
      siteId: null,
      standardSystemId: null,
      standardSystemVersion: null,
    });

    const result = await executeRfqStep(MOCK_DB, 'wf-test-123', 'user-123');

    expect(result.success).toBe(true);
    expect(result.step).toBe('rfq');
    expect(result.result?.quoteRequestId).toBe('quote-abc-123');
    expect(result.summary).toContain('RFQ draft created');
    expect(result.summary).toContain('quote-ab'); // .slice(0,8) of 'quote-abc-123'

    // Verify createQuoteRequest was called with correct structure
    expect(mockCreateQuote).toHaveBeenCalledWith(MOCK_DB, 'user-123', expect.objectContaining({
      sourceType: 'ai_design',
      chemistry: 'VRLA',
      systemVoltage: 125,
    }));

    // Verify quote_request_id was stored
    expect(mockUpdateResult).toHaveBeenCalledWith(
      MOCK_DB, 'wf-test-123', 'user-123', 'quote_request_id', 'quote-abc-123',
    );

    // Verify step was marked running then complete
    expect(mockUpdateStep).toHaveBeenCalledWith(
      MOCK_DB, 'wf-test-123', 'user-123', 'rfq', 'running',
    );
    expect(mockUpdateStepWithParams).toHaveBeenCalledWith(
      MOCK_DB, 'wf-test-123', 'user-123', 'rfq', 'complete', expect.objectContaining({
        resultSummary: expect.any(String),
      }),
    );
  });

  it('fails when requirements are missing', async () => {
    mockGetWorkflow.mockResolvedValue(mockWorkflow({ requirements: null }));

    const result = await executeRfqStep(MOCK_DB, 'wf-test-123', 'user-123');

    expect(result.success).toBe(false);
    expect(result.error).toContain('No requirements');
    expect(mockCreateQuote).not.toHaveBeenCalled();
  });

  it('fails when workflow not found', async () => {
    mockGetWorkflow.mockResolvedValue(null);

    const result = await executeRfqStep(MOCK_DB, 'wf-missing', 'user-123');

    expect(result.success).toBe(false);
    expect(result.error).toBe('Workflow not found');
  });

  it('handles createQuoteRequest throwing an error', async () => {
    mockGetWorkflow.mockResolvedValue(mockWorkflow());
    mockCreateQuote.mockRejectedValue(new Error('D1 insert failed'));

    const result = await executeRfqStep(MOCK_DB, 'wf-test-123', 'user-123');

    expect(result.success).toBe(false);
    expect(result.error).toBe('D1 insert failed');
    expect(mockUpdateStep).toHaveBeenCalledWith(
      MOCK_DB, 'wf-test-123', 'user-123', 'rfq', 'failed', 'D1 insert failed',
    );
  });

  it('works without sizing result — uses requirements capacityAh', async () => {
    mockGetWorkflow.mockResolvedValue(mockWorkflow({ sizingResult: null }));
    mockCreateQuote.mockResolvedValue({
      id: 'quote-no-sizing',
      userId: 'user-123',
      buyerName: null,
      buyerCompany: null,
      title: 'test',
      sourceType: 'ai_design',
      sourceDataJson: '{}',
      chemistry: 'VRLA',
      systemVoltage: 125,
      minCapacityAh: 400,
      quantity: 1,
      cellsPerString: null,
      applicationType: 'substation',
      deliveryRegion: null,
      deliveryCountry: null,
      deliveryCity: null,
      requiredByDate: null,
      urgency: 'standard',
      requirementsText: null,
      designConstraintsJson: null,
      status: 'draft',
      expiresAt: null,
      responseCount: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      acceptedResponseId: null,
      acceptedAt: null,
      sentAt: null,
      projectId: null,
      orgId: null,
      siteId: null,
      standardSystemId: null,
      standardSystemVersion: null,
    });

    const result = await executeRfqStep(MOCK_DB, 'wf-test-123', 'user-123');

    expect(result.success).toBe(true);
    expect(mockCreateQuote).toHaveBeenCalledWith(MOCK_DB, 'user-123', expect.objectContaining({
      minCapacityAh: 400,
    }));
  });
});

// ============================================================
// Tool wiring — verify new tools exist
// ============================================================
describe('workflow-project-tools wiring', () => {
  it('exports 4 new tools from createWorkflowProjectTools', async () => {
    const mockEnv = { DB: MOCK_DB } as Parameters<typeof createWorkflowProjectTools>[0];
    const tools = createWorkflowProjectTools(mockEnv, 'user-123');

    expect(tools).toHaveProperty('executeWorkflowFloorPlan');
    expect(tools).toHaveProperty('executeWorkflowSld');
    expect(tools).toHaveProperty('executeWorkflow3d');
    expect(tools).toHaveProperty('executeWorkflowRfq');
    // Also verify existing tools still present
    expect(tools).toHaveProperty('runProjectWorkflow');
    expect(tools).toHaveProperty('executeWorkflowSizing');
    expect(tools).toHaveProperty('executeWorkflowSpatial');
    expect(tools).toHaveProperty('updateWorkflowProgress');
  });
});

// ============================================================
// System prompt — verify skip text removed
// ============================================================
describe('system prompt updates', () => {
  it('no longer contains skip guidance', async () => {
    expect(BATTERY_ASSISTANT_PROMPT).not.toContain('mark as "skipped"');
    expect(BATTERY_ASSISTANT_PROMPT).not.toContain('client-side PDF downloads — mark as');
  });
});

// ============================================================
// ToolResultCard — verify new display names
// ============================================================
describe('ToolResultCard display names', () => {
  it('includes display names for all 4 new tools', async () => {
    expect(TOOL_DISPLAY_NAMES['executeWorkflowFloorPlan']).toBe('Preparing floor plan data');
    expect(TOOL_DISPLAY_NAMES['executeWorkflowSld']).toBe('Preparing single-line diagram data');
    expect(TOOL_DISPLAY_NAMES['executeWorkflow3d']).toBe('Preparing 3D visualization data');
    expect(TOOL_DISPLAY_NAMES['executeWorkflowRfq']).toBe('Creating draft RFQ');
  });
});

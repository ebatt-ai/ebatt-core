/**
 * Tests for EBATT-049 Sprint 4 — Project workflow orchestration.
 * Covers schemas, queries, tool helpers, card helpers, and wiring.
 */
vi.mock('server-only', () => ({}));
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  WORKFLOW_STATES,
  WORKFLOW_STEPS,
  STEP_LABELS,
  createWorkflowSchema,
  updateStepSchema,
  mapWorkflowRow,
} from '@/lib/project-workflow/schemas';
import type {
  WorkflowState,
  WorkflowStep,
  StepStatus,
  WorkflowStepEntry,
  ProjectWorkflowRow,
} from '@/lib/project-workflow/schemas';
import {
  buildPlanMessage,
  calculateCompletion,
} from '@/lib/ai/tools/workflow-project-tools';
import {
  getStepIcon,
  getStepColorClasses,
  getBannerClasses,
  getStepLabel,
} from '@/components/ai/cards/workflow-progress-cards';
import { TOOL_DISPLAY_NAMES } from '@/components/ai/ToolResultCard';

// ============================================================
// Schema Tests
// ============================================================

describe('WorkflowState enum', () => {
  it('should contain exactly 5 states', () => {
    expect(WORKFLOW_STATES).toHaveLength(5);
    expect(WORKFLOW_STATES).toEqual([
      'requirements', 'clarifying', 'recommending', 'executing', 'complete',
    ]);
  });
});

describe('WorkflowStep enum', () => {
  it('should contain exactly 8 steps', () => {
    expect(WORKFLOW_STEPS).toHaveLength(8);
    expect(WORKFLOW_STEPS).toEqual([
      'sizing', 'spatial', 'floor_plan', 'sld', '3d',
      'risk_assessment', 'logistics', 'rfq',
    ]);
  });
});

describe('STEP_LABELS', () => {
  it('should have labels for all steps', () => {
    for (const step of WORKFLOW_STEPS) {
      expect(STEP_LABELS[step]).toBeTruthy();
      expect(typeof STEP_LABELS[step]).toBe('string');
    }
  });

  it('should have human-readable labels', () => {
    expect(STEP_LABELS.sizing).toBe('IEEE 485 Battery Sizing');
    expect(STEP_LABELS.rfq).toBe('Request for Quotation');
    expect(STEP_LABELS['3d']).toBe('3D Visualization');
  });
});

describe('createWorkflowSchema', () => {
  it('should accept valid input', () => {
    const result = createWorkflowSchema.safeParse({
      batteryId: 'bat-123',
      batterySource: 'catalog',
      requirements: { voltage: 125 },
    });
    expect(result.success).toBe(true);
  });

  it('should reject empty batteryId', () => {
    const result = createWorkflowSchema.safeParse({
      batteryId: '',
      batterySource: 'catalog',
      requirements: {},
    });
    expect(result.success).toBe(false);
  });

  it('should reject invalid batterySource', () => {
    const result = createWorkflowSchema.safeParse({
      batteryId: 'bat-123',
      batterySource: 'other',
      requirements: {},
    });
    expect(result.success).toBe(false);
  });

  it('should accept optional steps array', () => {
    const result = createWorkflowSchema.safeParse({
      batteryId: 'bat-123',
      batterySource: 'user',
      requirements: {},
      steps: ['sizing', 'rfq'],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.steps).toEqual(['sizing', 'rfq']);
    }
  });

  it('should reject invalid step names', () => {
    const result = createWorkflowSchema.safeParse({
      batteryId: 'bat-123',
      batterySource: 'catalog',
      requirements: {},
      steps: ['sizing', 'invalid_step'],
    });
    expect(result.success).toBe(false);
  });

  it('should accept optional projectType', () => {
    const result = createWorkflowSchema.safeParse({
      batteryId: 'bat-123',
      batterySource: 'catalog',
      requirements: {},
      projectType: 'substation',
    });
    expect(result.success).toBe(true);
  });
});

describe('updateStepSchema', () => {
  it('should accept valid input', () => {
    const result = updateStepSchema.safeParse({
      workflowId: 'wf-123',
      step: 'sizing',
      status: 'complete',
      resultSummary: '125V, 400Ah, 60 cells',
    });
    expect(result.success).toBe(true);
  });

  it('should reject invalid step', () => {
    const result = updateStepSchema.safeParse({
      workflowId: 'wf-123',
      step: 'invalid',
      status: 'complete',
    });
    expect(result.success).toBe(false);
  });

  it('should reject invalid status', () => {
    const result = updateStepSchema.safeParse({
      workflowId: 'wf-123',
      step: 'sizing',
      status: 'invalid',
    });
    expect(result.success).toBe(false);
  });

  it('should accept all valid statuses', () => {
    const statuses: StepStatus[] = ['pending', 'running', 'complete', 'failed', 'skipped'];
    for (const status of statuses) {
      const result = updateStepSchema.safeParse({
        workflowId: 'wf-123',
        step: 'sizing',
        status,
      });
      expect(result.success).toBe(true);
    }
  });

  it('should make resultSummary optional', () => {
    const result = updateStepSchema.safeParse({
      workflowId: 'wf-123',
      step: 'spatial',
      status: 'running',
    });
    expect(result.success).toBe(true);
  });
});

// ============================================================
// mapWorkflowRow Tests
// ============================================================

describe('mapWorkflowRow', () => {
  const baseRow: ProjectWorkflowRow = {
    id: 'wf-1',
    user_id: 'user-1',
    project_type: 'substation',
    requirements_json: '{"voltage":125}',
    selected_battery_id: 'bat-1',
    selected_battery_source: 'catalog',
    workflow_state: 'executing',
    completed_steps: '[{"step":"sizing","status":"complete","resultSummary":"125V 400Ah"},{"step":"spatial","status":"pending"}]',
    sizing_result_json: '{"capacity":400}',
    spatial_result_json: null,
    quote_request_id: null,
    created_at: 1709800000,
    updated_at: 1709800100,
  };

  it('should map all fields correctly', () => {
    const result = mapWorkflowRow(baseRow);
    expect(result.id).toBe('wf-1');
    expect(result.userId).toBe('user-1');
    expect(result.projectType).toBe('substation');
    expect(result.requirements).toEqual({ voltage: 125 });
    expect(result.selectedBatteryId).toBe('bat-1');
    expect(result.selectedBatterySource).toBe('catalog');
    expect(result.workflowState).toBe('executing');
    expect(result.sizingResult).toEqual({ capacity: 400 });
    expect(result.spatialResult).toBeNull();
    expect(result.quoteRequestId).toBeNull();
  });

  it('should parse steps from JSON', () => {
    const result = mapWorkflowRow(baseRow);
    expect(result.steps).toHaveLength(2);
    expect(result.steps[0]).toEqual({ step: 'sizing', status: 'complete', resultSummary: '125V 400Ah' });
    expect(result.steps[1]).toEqual({ step: 'spatial', status: 'pending' });
  });

  it('should handle invalid completed_steps JSON gracefully', () => {
    const row = { ...baseRow, completed_steps: 'not-json' };
    const result = mapWorkflowRow(row);
    expect(result.steps).toEqual([]);
  });

  it('should handle null requirements_json', () => {
    const row = { ...baseRow, requirements_json: null };
    const result = mapWorkflowRow(row);
    expect(result.requirements).toBeNull();
  });

  it('should handle null sizing_result_json', () => {
    const row = { ...baseRow, sizing_result_json: null };
    const result = mapWorkflowRow(row);
    expect(result.sizingResult).toBeNull();
  });
});

// ============================================================
// Tool Helper Tests
// ============================================================

describe('buildPlanMessage', () => {
  it('should generate a plan message with all steps', () => {
    const steps: WorkflowStepEntry[] = WORKFLOW_STEPS.map((step) => ({
      step,
      status: 'pending' as StepStatus,
    }));
    const message = buildPlanMessage(steps);
    expect(message).toContain('8 steps');
    expect(message).toContain('1. IEEE 485 Battery Sizing');
    expect(message).toContain('8. Request for Quotation');
    expect(message).toContain('Execute each step in order');
  });

  it('should generate a plan message with subset of steps', () => {
    const steps: WorkflowStepEntry[] = [
      { step: 'sizing', status: 'pending' },
      { step: 'rfq', status: 'pending' },
    ];
    const message = buildPlanMessage(steps);
    expect(message).toContain('2 steps');
    expect(message).toContain('1. IEEE 485 Battery Sizing');
    expect(message).toContain('2. Request for Quotation');
  });
});

describe('calculateCompletion', () => {
  it('should return 0 for empty steps', () => {
    expect(calculateCompletion([])).toBe(0);
  });

  it('should return 0 for all pending steps', () => {
    const steps: WorkflowStepEntry[] = [
      { step: 'sizing', status: 'pending' },
      { step: 'spatial', status: 'pending' },
    ];
    expect(calculateCompletion(steps)).toBe(0);
  });

  it('should return 100 for all complete steps', () => {
    const steps: WorkflowStepEntry[] = [
      { step: 'sizing', status: 'complete' },
      { step: 'spatial', status: 'complete' },
    ];
    expect(calculateCompletion(steps)).toBe(100);
  });

  it('should count failed and skipped as terminal', () => {
    const steps: WorkflowStepEntry[] = [
      { step: 'sizing', status: 'complete' },
      { step: 'spatial', status: 'failed' },
      { step: 'floor_plan', status: 'skipped' },
      { step: 'sld', status: 'pending' },
    ];
    expect(calculateCompletion(steps)).toBe(75);
  });

  it('should not count running as terminal', () => {
    const steps: WorkflowStepEntry[] = [
      { step: 'sizing', status: 'complete' },
      { step: 'spatial', status: 'running' },
    ];
    expect(calculateCompletion(steps)).toBe(50);
  });

  it('should handle single step', () => {
    expect(calculateCompletion([{ step: 'sizing', status: 'complete' }])).toBe(100);
    expect(calculateCompletion([{ step: 'sizing', status: 'pending' }])).toBe(0);
  });
});

// ============================================================
// Card Helper Tests
// ============================================================

describe('getStepIcon', () => {
  it('should return checkmark for complete', () => {
    expect(getStepIcon('complete')).toBe('\u2713');
  });

  it('should return X for failed', () => {
    expect(getStepIcon('failed')).toBe('\u2717');
  });

  it('should return em dash for skipped', () => {
    expect(getStepIcon('skipped')).toBe('\u2014');
  });

  it('should return circle for pending', () => {
    expect(getStepIcon('pending')).toBe('\u25CB');
  });

  it('should return circle for running', () => {
    expect(getStepIcon('running')).toBe('\u25CB');
  });

  it('should return circle for unknown status', () => {
    expect(getStepIcon('unknown')).toBe('\u25CB');
  });
});

describe('getStepColorClasses', () => {
  it('should return green classes for complete', () => {
    expect(getStepColorClasses('complete')).toContain('text-green-400');
  });

  it('should return blue with pulse for running', () => {
    const classes = getStepColorClasses('running');
    expect(classes).toContain('text-blue-400');
    expect(classes).toContain('animate-pulse');
  });

  it('should return red classes for failed', () => {
    expect(getStepColorClasses('failed')).toContain('text-red-400');
  });

  it('should return slate classes for pending', () => {
    expect(getStepColorClasses('pending')).toContain('text-slate-400');
  });

  it('should return slate classes for skipped', () => {
    expect(getStepColorClasses('skipped')).toContain('text-slate-500');
  });
});

describe('getBannerClasses', () => {
  it('should return green for complete', () => {
    expect(getBannerClasses('complete')).toContain('bg-green-500/10');
  });

  it('should return blue for executing', () => {
    expect(getBannerClasses('executing')).toContain('bg-blue-500/10');
  });

  it('should return slate for other states', () => {
    expect(getBannerClasses('requirements')).toContain('bg-slate-800/50');
  });
});

describe('getStepLabel', () => {
  it('should return label for valid steps', () => {
    expect(getStepLabel('sizing')).toBe('IEEE 485 Battery Sizing');
    expect(getStepLabel('spatial')).toBe('Spatial Layout Optimization');
    expect(getStepLabel('floor_plan')).toBe('Floor Plan Drawing');
    expect(getStepLabel('sld')).toBe('Single-Line Diagram');
    expect(getStepLabel('3d')).toBe('3D Visualization');
    expect(getStepLabel('rfq')).toBe('Request for Quotation');
  });

  it('should return raw step name for unknown steps', () => {
    expect(getStepLabel('unknown_step')).toBe('unknown_step');
  });
});

// ============================================================
// ToolResultCard Wiring Tests
// ============================================================

describe('TOOL_DISPLAY_NAMES', () => {
  it('should include runProjectWorkflow', () => {
    expect(TOOL_DISPLAY_NAMES.runProjectWorkflow).toBe('Starting design workflow');
  });

  it('should include updateWorkflowProgress', () => {
    expect(TOOL_DISPLAY_NAMES.updateWorkflowProgress).toBe('Updating workflow progress');
  });
});

// ============================================================
// Query Layer Tests (mock D1)
// ============================================================

describe('createProjectWorkflow', () => {
  it('should call D1 with correct SQL and return mapped workflow', async () => {
    const mockRow: ProjectWorkflowRow = {
      id: 'test-uuid',
      user_id: 'user-1',
      project_type: 'substation',
      requirements_json: '{"voltage":125}',
      selected_battery_id: 'bat-1',
      selected_battery_source: 'catalog',
      workflow_state: 'executing',
      completed_steps: '[{"step":"sizing","status":"pending"},{"step":"spatial","status":"pending"}]',
      sizing_result_json: null,
      spatial_result_json: null,
      quote_request_id: null,
      created_at: 1709800000,
      updated_at: 1709800000,
    };

    const mockFirst = vi.fn().mockResolvedValue(mockRow);
    const mockRun = vi.fn().mockResolvedValue({ success: true });
    const mockBind = vi.fn().mockReturnValue({ run: mockRun, first: mockFirst });
    const mockPrepare = vi.fn().mockReturnValue({ bind: mockBind });
    const mockDb = { prepare: mockPrepare } as unknown as import('@/lib/cloudflare-types').D1Database;

    const { createProjectWorkflow } = await import('@/lib/project-workflow/queries');
    const result = await createProjectWorkflow(mockDb, 'user-1', {
      batteryId: 'bat-1',
      batterySource: 'catalog',
      requirements: { voltage: 125 },
      projectType: 'substation',
      steps: ['sizing', 'spatial'],
    });

    expect(result.userId).toBe('user-1');
    expect(result.workflowState).toBe('executing');
    expect(result.steps).toHaveLength(2);
    expect(mockPrepare).toHaveBeenCalledTimes(2); // INSERT + SELECT
  });
});

describe('getProjectWorkflow', () => {
  it('should return null for non-existent workflow', async () => {
    const mockFirst = vi.fn().mockResolvedValue(null);
    const mockBind = vi.fn().mockReturnValue({ first: mockFirst });
    const mockPrepare = vi.fn().mockReturnValue({ bind: mockBind });
    const mockDb = { prepare: mockPrepare } as unknown as import('@/lib/cloudflare-types').D1Database;

    const { getProjectWorkflow } = await import('@/lib/project-workflow/queries');
    const result = await getProjectWorkflow(mockDb, 'nonexistent', 'user-1');
    expect(result).toBeNull();
  });

  it('should enforce user isolation', async () => {
    const mockFirst = vi.fn().mockResolvedValue(null);
    const mockBind = vi.fn().mockReturnValue({ first: mockFirst });
    const mockPrepare = vi.fn().mockReturnValue({ bind: mockBind });
    const mockDb = { prepare: mockPrepare } as unknown as import('@/lib/cloudflare-types').D1Database;

    const { getProjectWorkflow } = await import('@/lib/project-workflow/queries');
    await getProjectWorkflow(mockDb, 'wf-1', 'user-1');

    // Verify both workflowId and userId were bound
    expect(mockBind).toHaveBeenCalledWith('wf-1', 'user-1');
  });
});

describe('updateWorkflowStep', () => {
  it('should update step status and return updated steps', async () => {
    const initialSteps: WorkflowStepEntry[] = [
      { step: 'sizing', status: 'pending' },
      { step: 'spatial', status: 'pending' },
    ];

    const mockFirst = vi.fn().mockResolvedValue({
      completed_steps: JSON.stringify(initialSteps),
      workflow_state: 'executing',
    });
    const mockRun = vi.fn().mockResolvedValue({ success: true });
    const mockBind = vi.fn().mockReturnValue({ first: mockFirst, run: mockRun });
    const mockPrepare = vi.fn().mockReturnValue({ bind: mockBind });
    const mockDb = { prepare: mockPrepare } as unknown as import('@/lib/cloudflare-types').D1Database;

    const { updateWorkflowStep } = await import('@/lib/project-workflow/queries');
    const result = await updateWorkflowStep(mockDb, 'wf-1', 'user-1', 'sizing', 'complete', '125V 400Ah');

    expect(result[0].status).toBe('complete');
    expect(result[0].resultSummary).toBe('125V 400Ah');
    expect(result[1].status).toBe('pending'); // unchanged
  });

  it('should transition to complete when all steps terminal', async () => {
    const initialSteps: WorkflowStepEntry[] = [
      { step: 'sizing', status: 'complete' },
      { step: 'spatial', status: 'pending' }, // will be set to complete
    ];

    const mockFirst = vi.fn().mockResolvedValue({
      completed_steps: JSON.stringify(initialSteps),
      workflow_state: 'executing',
    });
    const mockRun = vi.fn().mockResolvedValue({ success: true });
    const mockBind = vi.fn().mockReturnValue({ first: mockFirst, run: mockRun });
    const mockPrepare = vi.fn().mockReturnValue({ bind: mockBind });
    const mockDb = { prepare: mockPrepare } as unknown as import('@/lib/cloudflare-types').D1Database;

    const { updateWorkflowStep } = await import('@/lib/project-workflow/queries');
    await updateWorkflowStep(mockDb, 'wf-1', 'user-1', 'spatial', 'complete');

    // Check that the UPDATE was called with 'complete' state
    const updateCall = mockBind.mock.calls[1]; // second bind call is the UPDATE
    expect(updateCall).toBeDefined();
    const stepsJson = updateCall[0];
    const updatedSteps = JSON.parse(stepsJson);
    expect(updatedSteps.every((s: WorkflowStepEntry) => s.status === 'complete')).toBe(true);
    expect(updateCall[1]).toBe('complete'); // new state
  });

  it('should throw for non-existent workflow', async () => {
    const mockFirst = vi.fn().mockResolvedValue(null);
    const mockBind = vi.fn().mockReturnValue({ first: mockFirst });
    const mockPrepare = vi.fn().mockReturnValue({ bind: mockBind });
    const mockDb = { prepare: mockPrepare } as unknown as import('@/lib/cloudflare-types').D1Database;

    const { updateWorkflowStep } = await import('@/lib/project-workflow/queries');
    await expect(
      updateWorkflowStep(mockDb, 'nonexistent', 'user-1', 'sizing', 'complete'),
    ).rejects.toThrow('Workflow not found');
  });
});

describe('getActiveWorkflow', () => {
  it('should return most recent non-complete workflow', async () => {
    const mockRow: ProjectWorkflowRow = {
      id: 'wf-active',
      user_id: 'user-1',
      project_type: null,
      requirements_json: null,
      selected_battery_id: null,
      selected_battery_source: null,
      workflow_state: 'executing',
      completed_steps: '[]',
      sizing_result_json: null,
      spatial_result_json: null,
      quote_request_id: null,
      created_at: 1709800000,
      updated_at: 1709800000,
    };

    const mockFirst = vi.fn().mockResolvedValue(mockRow);
    const mockBind = vi.fn().mockReturnValue({ first: mockFirst });
    const mockPrepare = vi.fn().mockReturnValue({ bind: mockBind });
    const mockDb = { prepare: mockPrepare } as unknown as import('@/lib/cloudflare-types').D1Database;

    const { getActiveWorkflow } = await import('@/lib/project-workflow/queries');
    const result = await getActiveWorkflow(mockDb, 'user-1');
    expect(result).not.toBeNull();
    expect(result?.id).toBe('wf-active');
    expect(result?.workflowState).toBe('executing');
  });
});

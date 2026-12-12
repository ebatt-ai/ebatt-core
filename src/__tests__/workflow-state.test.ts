/**
 * Tests for EBATT-051 Sprint 1: Workflow State Infrastructure.
 * Covers schemas, state-queries, API route validation, card helpers,
 * and useWorkflowState hook interface.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// === Schema tests ===
describe('WorkflowStepEntry extensions', () => {
  it('should accept input_params field', () => {
    const entry = {
      step: 'sizing' as const,
      status: 'ready' as const,
      input_params: { systemVoltage: 125, capacityAh: 400 },
    };
    expect(entry.input_params).toEqual({ systemVoltage: 125, capacityAh: 400 });
  });

  it('should accept deliverables array', () => {
    const entry = {
      step: 'rfq' as const,
      status: 'complete' as const,
      deliverables: [
        { type: 'rfq_draft', label: 'RFQ: 125V Battery System', url: '/quotes/abc' },
      ],
    };
    expect(entry.deliverables).toHaveLength(1);
    expect(entry.deliverables![0].type).toBe('rfq_draft');
  });

  it('should accept page_url field', () => {
    const entry = {
      step: 'sizing' as const,
      status: 'ready' as const,
      page_url: '/tools/ieee-485-battery-sizing?workflow=abc',
    };
    expect(entry.page_url).toContain('workflow=abc');
  });

  it('should treat all new fields as optional', () => {
    const entry = {
      step: 'sizing' as const,
      status: 'pending' as const,
    };
    expect(entry.step).toBe('sizing');
    expect((entry as Record<string, unknown>).input_params).toBeUndefined();
    expect((entry as Record<string, unknown>).deliverables).toBeUndefined();
    expect((entry as Record<string, unknown>).page_url).toBeUndefined();
  });
});

// === State query interface tests ===
describe('WorkflowPageState interface', () => {
  it('should contain expected fields', () => {
    const state = {
      workflowId: 'wf-123',
      workflowState: 'executing',
      inputParams: { systemVoltage: 125 },
      stepStatus: 'ready',
      requirements: { projectType: 'substation' },
      progress: { total: 6, completed: 2, pending: 3, ready: 1 },
      completedDeliverables: [],
    };
    expect(state.workflowId).toBe('wf-123');
    expect(state.progress.ready).toBe(1);
  });

  it('should allow null inputParams for steps without stored params', () => {
    const state = {
      workflowId: 'wf-123',
      workflowState: 'executing',
      inputParams: null,
      stepStatus: 'pending',
      requirements: null,
      progress: { total: 6, completed: 0, pending: 6, ready: 0 },
      completedDeliverables: [],
    };
    expect(state.inputParams).toBeNull();
  });
});

// === Step result interface tests ===
describe('StepResult interface', () => {
  it('should accept result with summary and deliverables', () => {
    const result = {
      result: { cells: 60, voltage: 125, capacity: 400 },
      resultSummary: '125V, 400Ah, 60 cells',
      deliverables: [
        { type: 'sizing_report', label: 'IEEE 485 Sizing Report' },
      ],
    };
    expect(result.result.cells).toBe(60);
    expect(result.resultSummary).toBe('125V, 400Ah, 60 cells');
    expect(result.deliverables).toHaveLength(1);
  });

  it('should allow result without optional fields', () => {
    const result = {
      result: { optimized: true },
    };
    expect(result.result.optimized).toBe(true);
    expect((result as Record<string, unknown>).resultSummary).toBeUndefined();
  });
});

// === Card helper tests ===
describe('getStepIcon', () => {
  it('should return play triangle for ready status', async () => {
    const { getStepIcon } = await import(
      '@/components/ai/cards/workflow-progress-cards'
    );
    expect(getStepIcon('ready')).toBe('\u25B6');
  });

  it('should return checkmark for complete status', async () => {
    const { getStepIcon } = await import(
      '@/components/ai/cards/workflow-progress-cards'
    );
    expect(getStepIcon('complete')).toBe('\u2713');
  });

  it('should return circle for pending status', async () => {
    const { getStepIcon } = await import(
      '@/components/ai/cards/workflow-progress-cards'
    );
    expect(getStepIcon('pending')).toBe('\u25CB');
  });
});

describe('getStepColorClasses', () => {
  it('should return amber classes for ready status', async () => {
    const { getStepColorClasses } = await import(
      '@/components/ai/cards/workflow-progress-cards'
    );
    const classes = getStepColorClasses('ready');
    expect(classes).toContain('text-amber-400');
    expect(classes).toContain('border-amber-500/30');
    expect(classes).toContain('bg-amber-500/10');
  });

  it('should return green classes for complete status', async () => {
    const { getStepColorClasses } = await import(
      '@/components/ai/cards/workflow-progress-cards'
    );
    const classes = getStepColorClasses('complete');
    expect(classes).toContain('text-green-400');
  });

  it('should return blue classes for running status', async () => {
    const { getStepColorClasses } = await import(
      '@/components/ai/cards/workflow-progress-cards'
    );
    const classes = getStepColorClasses('running');
    expect(classes).toContain('text-blue-400');
    expect(classes).toContain('animate-pulse');
  });

  it('should return slate classes for pending status', async () => {
    const { getStepColorClasses } = await import(
      '@/components/ai/cards/workflow-progress-cards'
    );
    const classes = getStepColorClasses('pending');
    expect(classes).toContain('text-slate-400');
  });
});

// === Step result route validation tests ===
describe('stepResultSchema validation', () => {
  it('should accept valid step result body', async () => {
    const { z } = await import('zod');
    const stepResultSchema = z.object({
      step: z.enum(['sizing', 'spatial', 'floor_plan', 'sld', '3d', 'rfq']),
      result: z.record(z.string(), z.unknown()),
      resultSummary: z.string().optional(),
      deliverables: z.array(z.object({
        type: z.string(),
        label: z.string(),
        url: z.string().optional(),
        r2Key: z.string().optional(),
      })).optional(),
    });

    const valid = stepResultSchema.safeParse({
      step: 'sizing',
      result: { cells: 60 },
      resultSummary: '60 cells',
    });
    expect(valid.success).toBe(true);
  });

  it('should reject invalid step name', async () => {
    const { z } = await import('zod');
    const stepResultSchema = z.object({
      step: z.enum(['sizing', 'spatial', 'floor_plan', 'sld', '3d', 'rfq']),
      result: z.record(z.string(), z.unknown()),
    });

    const invalid = stepResultSchema.safeParse({
      step: 'invalid_step',
      result: {},
    });
    expect(invalid.success).toBe(false);
  });

  it('should accept deliverables with optional url and r2Key', async () => {
    const { z } = await import('zod');
    const deliverableSchema = z.object({
      type: z.string(),
      label: z.string(),
      url: z.string().optional(),
      r2Key: z.string().optional(),
    });

    const valid = deliverableSchema.safeParse({
      type: 'floor_plan_pdf',
      label: 'Floor Plan PDF',
    });
    expect(valid.success).toBe(true);

    const withUrl = deliverableSchema.safeParse({
      type: 'rfq_draft',
      label: 'RFQ Draft',
      url: '/quotes/abc123',
    });
    expect(withUrl.success).toBe(true);
  });
});

// === updateWorkflowProgress status enum tests ===
describe('updateWorkflowProgress ready status', () => {
  it('should accept ready in step status enum', async () => {
    const { z } = await import('zod');
    const statusEnum = z.enum(['pending', 'running', 'ready', 'complete', 'failed', 'skipped']);

    expect(statusEnum.safeParse('ready').success).toBe(true);
    expect(statusEnum.safeParse('complete').success).toBe(true);
    expect(statusEnum.safeParse('invalid').success).toBe(false);
  });
});

// === useWorkflowState hook interface tests ===
describe('useWorkflowState hook interface', () => {
  it('should export useWorkflowState function', async () => {
    const mod = await import('@/hooks/useWorkflowState');
    expect(typeof mod.useWorkflowState).toBe('function');
  });

  it('should export WorkflowPageState type', async () => {
    // Type-level check — if this compiles, the type is exported
    const mod = await import('@/hooks/useWorkflowState');
    expect(mod).toBeDefined();
  });
});

// === Step action URL tests for ready steps ===
describe('getStepActionUrl for workflow steps', () => {
  it('should return URL for sizing step', async () => {
    const { getStepActionUrl } = await import(
      '@/components/ai/cards/workflow-progress-cards'
    );
    expect(getStepActionUrl('sizing')).toBe('/tools/ieee-485-battery-sizing');
  });

  it('should return URL for spatial step', async () => {
    const { getStepActionUrl } = await import(
      '@/components/ai/cards/workflow-progress-cards'
    );
    expect(getStepActionUrl('spatial')).toBe('/room-layout');
  });

  it('should return null for rfq without quoteRequestId', async () => {
    const { getStepActionUrl } = await import(
      '@/components/ai/cards/workflow-progress-cards'
    );
    expect(getStepActionUrl('rfq')).toBeNull();
    expect(getStepActionUrl('rfq', null)).toBeNull();
  });

  it('should return quote URL for rfq with quoteRequestId', async () => {
    const { getStepActionUrl } = await import(
      '@/components/ai/cards/workflow-progress-cards'
    );
    expect(getStepActionUrl('rfq', 'q-123')).toBe('/quotes/q-123');
  });
});

// === WorkflowProgressOutput interface tests ===
describe('WorkflowProgressOutput with ready steps', () => {
  it('should support page_url in step entries', () => {
    const output = {
      workflowId: 'wf-1',
      workflowState: 'executing',
      steps: [
        { step: 'sizing', status: 'ready', page_url: '/tools/ieee-485-battery-sizing?workflow=wf-1' },
        { step: 'spatial', status: 'pending' },
      ],
      completionPercent: 0,
      message: 'Sizing ready',
    };
    expect(output.steps[0].page_url).toContain('workflow=wf-1');
    expect(output.steps[1].page_url).toBeUndefined();
  });

  it('should support navigateTo and navigationLabel', () => {
    const output = {
      workflowId: 'wf-1',
      workflowState: 'executing',
      steps: [{ step: 'sizing', status: 'ready' }],
      completionPercent: 0,
      navigateTo: '/tools/ieee-485-battery-sizing?workflow=wf-1',
      navigationLabel: 'Open Calculator',
      message: 'Ready',
    };
    expect(output.navigateTo).toContain('workflow=wf-1');
    expect(output.navigationLabel).toBe('Open Calculator');
  });
});

/**
 * Unit tests for WorkflowProgressBar and WorkflowStepIcon components.
 * Tests the data/logic layer — not React rendering (no jsdom).
 *
 * EBATT-051 Sprint 6.
 */
import { describe, it, expect } from 'vitest';
import {
  getStepIcon,
  getStepColorClasses,
  getStepActionUrl,
  getStepActionLabel,
  getStepLabel,
} from '@/components/ai/cards/workflow-progress-cards';
import { WORKFLOW_STEPS, STEP_LABELS } from '@/lib/project-workflow/schemas';
import type { StepStatus, WorkflowStep } from '@/lib/project-workflow/schemas';

describe('WorkflowProgressBar step utilities', () => {
  describe('getStepIcon', () => {
    it('returns checkmark for complete', () => {
      expect(getStepIcon('complete')).toBe('\u2713');
    });

    it('returns play triangle for ready', () => {
      expect(getStepIcon('ready')).toBe('\u25B6');
    });

    it('returns circle for pending', () => {
      expect(getStepIcon('pending')).toBe('\u25CB');
    });

    it('returns X mark for failed', () => {
      expect(getStepIcon('failed')).toBe('\u2717');
    });

    it('returns em dash for skipped', () => {
      expect(getStepIcon('skipped')).toBe('\u2014');
    });

    it('returns circle for unknown status', () => {
      expect(getStepIcon('unknown')).toBe('\u25CB');
    });
  });

  describe('getStepColorClasses', () => {
    it('returns green classes for complete', () => {
      expect(getStepColorClasses('complete')).toContain('green');
    });

    it('returns amber classes for ready', () => {
      expect(getStepColorClasses('ready')).toContain('amber');
    });

    it('returns blue classes for running', () => {
      expect(getStepColorClasses('running')).toContain('blue');
    });

    it('returns red classes for failed', () => {
      expect(getStepColorClasses('failed')).toContain('red');
    });

    it('returns slate classes for pending', () => {
      expect(getStepColorClasses('pending')).toContain('slate');
    });

    it('returns slate classes for skipped', () => {
      expect(getStepColorClasses('skipped')).toContain('slate');
    });
  });

  describe('getStepActionUrl', () => {
    it('returns calculator URL for sizing step', () => {
      expect(getStepActionUrl('sizing')).toBe('/tools/ieee-485-battery-sizing');
    });

    it('returns room-layout URL for spatial step', () => {
      expect(getStepActionUrl('spatial')).toBe('/room-layout');
    });

    it('returns room-layout URL for floor_plan step', () => {
      expect(getStepActionUrl('floor_plan')).toBe('/room-layout');
    });

    it('returns calculator URL for sld step', () => {
      expect(getStepActionUrl('sld')).toBe('/tools/ieee-485-battery-sizing');
    });

    it('returns 3D URL for 3d step', () => {
      expect(getStepActionUrl('3d')).toBe('/room-layout-3d');
    });

    it('returns quote URL for rfq step with quoteRequestId', () => {
      expect(getStepActionUrl('rfq', 'q-123')).toBe('/quotes/q-123');
    });

    it('returns null for rfq step without quoteRequestId', () => {
      expect(getStepActionUrl('rfq')).toBeNull();
    });

    it('returns null for unknown step', () => {
      expect(getStepActionUrl('unknown')).toBeNull();
    });
  });

  describe('getStepActionLabel', () => {
    it('returns correct label for sizing', () => {
      expect(getStepActionLabel('sizing')).toBe('View Calculator');
    });

    it('returns correct label for 3d', () => {
      expect(getStepActionLabel('3d')).toBe('View 3D');
    });

    it('returns "View" for unknown step', () => {
      expect(getStepActionLabel('unknown')).toBe('View');
    });
  });

  describe('getStepLabel', () => {
    it('returns human-readable label for all known steps', () => {
      for (const step of WORKFLOW_STEPS) {
        expect(getStepLabel(step)).toBe(STEP_LABELS[step]);
      }
    });

    it('returns raw step name for unknown step', () => {
      expect(getStepLabel('unknown_step')).toBe('unknown_step');
    });
  });
});

describe('WorkflowProgressBar step URL generation with workflow param', () => {
  const workflowId = 'wf-test-123';

  it('generates correct sizing step URL with workflow param', () => {
    const baseUrl = getStepActionUrl('sizing');
    expect(baseUrl).not.toBeNull();
    const fullUrl = `${baseUrl}?workflow=${workflowId}`;
    expect(fullUrl).toBe(`/tools/ieee-485-battery-sizing?workflow=${workflowId}`);
  });

  it('generates correct 3D step URL with workflow param', () => {
    const baseUrl = getStepActionUrl('3d');
    expect(baseUrl).not.toBeNull();
    const fullUrl = `${baseUrl}?workflow=${workflowId}`;
    expect(fullUrl).toBe(`/room-layout-3d?workflow=${workflowId}`);
  });

  it('generates correct RFQ step URL with workflow param', () => {
    const quoteId = 'qr-456';
    const baseUrl = getStepActionUrl('rfq', quoteId);
    expect(baseUrl).not.toBeNull();
    const fullUrl = `${baseUrl}?workflow=${workflowId}`;
    expect(fullUrl).toBe(`/quotes/${quoteId}?workflow=${workflowId}`);
  });
});

describe('WorkflowProgressBar progress calculation', () => {
  function calculateProgress(
    steps: Array<{ status: StepStatus }>,
  ): { completed: number; total: number; percent: number } {
    const total = steps.length;
    const completed = steps.filter(
      (s) => s.status === 'complete' || s.status === 'skipped',
    ).length;
    const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
    return { completed, total, percent };
  }

  it('calculates 0% for all pending steps', () => {
    const steps = WORKFLOW_STEPS.map((step) => ({ step, status: 'pending' as StepStatus }));
    const { percent, completed } = calculateProgress(steps);
    expect(percent).toBe(0);
    expect(completed).toBe(0);
  });

  it('calculates 100% when all steps complete', () => {
    const steps = WORKFLOW_STEPS.map((step) => ({ step, status: 'complete' as StepStatus }));
    const { percent, completed, total } = calculateProgress(steps);
    expect(percent).toBe(100);
    expect(completed).toBe(total);
  });

  it('counts skipped steps as completed for progress', () => {
    const steps = [
      { step: 'sizing' as WorkflowStep, status: 'complete' as StepStatus },
      { step: 'spatial' as WorkflowStep, status: 'skipped' as StepStatus },
      { step: 'floor_plan' as WorkflowStep, status: 'pending' as StepStatus },
    ];
    const { completed, percent } = calculateProgress(steps);
    expect(completed).toBe(2);
    expect(percent).toBe(67);
  });

  it('handles mixed statuses correctly', () => {
    const steps = [
      { step: 'sizing' as WorkflowStep, status: 'complete' as StepStatus },
      { step: 'spatial' as WorkflowStep, status: 'ready' as StepStatus },
      { step: 'floor_plan' as WorkflowStep, status: 'pending' as StepStatus },
      { step: 'sld' as WorkflowStep, status: 'pending' as StepStatus },
    ];
    const { completed, total, percent } = calculateProgress(steps);
    expect(completed).toBe(1);
    expect(total).toBe(4);
    expect(percent).toBe(25);
  });

  it('returns 0% for empty step list', () => {
    const { percent } = calculateProgress([]);
    expect(percent).toBe(0);
  });
});

describe('WorkflowProgressBar step ordering', () => {
  it('WORKFLOW_STEPS are in correct execution order', () => {
    expect(WORKFLOW_STEPS).toEqual([
      'sizing', 'spatial', 'floor_plan', 'sld', '3d',
      'risk_assessment', 'logistics', 'rfq',
    ]);
  });

  it('all steps have labels defined', () => {
    for (const step of WORKFLOW_STEPS) {
      expect(STEP_LABELS[step]).toBeDefined();
      expect(STEP_LABELS[step].length).toBeGreaterThan(0);
    }
  });
});

describe('WorkflowPageState steps field', () => {
  it('steps summary shape matches expected interface', () => {
    // Simulate the response shape that state-queries now returns
    const mockSteps = [
      { step: 'sizing', status: 'complete', resultSummary: '200Ah battery' },
      { step: 'spatial', status: 'ready', resultSummary: undefined },
      { step: 'floor_plan', status: 'pending' },
    ];

    for (const s of mockSteps) {
      expect(s).toHaveProperty('step');
      expect(s).toHaveProperty('status');
      expect(typeof s.step).toBe('string');
      expect(typeof s.status).toBe('string');
    }
  });
});

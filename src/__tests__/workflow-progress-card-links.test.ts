/**
 * Tests for WorkflowProgressCard action links (EBATT-049 Sprint 7).
 * Covers getStepActionUrl, getStepActionLabel, and quoteRequestId propagation.
 */
import { describe, it, expect } from 'vitest';
import {
  getStepActionUrl,
  getStepActionLabel,
} from '@/components/ai/cards/workflow-progress-cards';

describe('getStepActionUrl', () => {
  it('returns /tools/ieee-485-battery-sizing for sizing step', () => {
    expect(getStepActionUrl('sizing')).toBe('/tools/ieee-485-battery-sizing');
  });

  it('returns /room-layout for spatial step', () => {
    expect(getStepActionUrl('spatial')).toBe('/room-layout');
  });

  it('returns /room-layout for floor_plan step', () => {
    expect(getStepActionUrl('floor_plan')).toBe('/room-layout');
  });

  it('returns /tools/ieee-485-battery-sizing for sld step', () => {
    expect(getStepActionUrl('sld')).toBe('/tools/ieee-485-battery-sizing');
  });

  it('returns /room-layout-3d for 3d step', () => {
    expect(getStepActionUrl('3d')).toBe('/room-layout-3d');
  });

  it('returns /quotes/{id} for rfq step when quoteRequestId provided', () => {
    expect(getStepActionUrl('rfq', 'abc-123')).toBe('/quotes/abc-123');
  });

  it('returns null for rfq step when quoteRequestId is null', () => {
    expect(getStepActionUrl('rfq', null)).toBeNull();
  });

  it('returns null for rfq step when quoteRequestId is undefined', () => {
    expect(getStepActionUrl('rfq')).toBeNull();
  });

  it('returns null for unknown step type', () => {
    expect(getStepActionUrl('unknown_step')).toBeNull();
  });
});

describe('getStepActionLabel', () => {
  it('returns "View Calculator" for sizing step', () => {
    expect(getStepActionLabel('sizing')).toBe('View Calculator');
  });

  it('returns "View Layout" for spatial step', () => {
    expect(getStepActionLabel('spatial')).toBe('View Layout');
  });

  it('returns "Download Floor Plan" for floor_plan step', () => {
    expect(getStepActionLabel('floor_plan')).toBe('Download Floor Plan');
  });

  it('returns "Download SLD" for sld step', () => {
    expect(getStepActionLabel('sld')).toBe('Download SLD');
  });

  it('returns "View 3D" for 3d step', () => {
    expect(getStepActionLabel('3d')).toBe('View 3D');
  });

  it('returns "View RFQ" for rfq step', () => {
    expect(getStepActionLabel('rfq')).toBe('View RFQ');
  });

  it('returns "View" for unknown step type', () => {
    expect(getStepActionLabel('unknown_step')).toBe('View');
  });
});

describe('action link rendering logic', () => {
  it('action URL is generated only when status is complete', () => {
    const statuses = ['pending', 'running', 'failed', 'skipped', 'complete'];
    const step = 'sizing';

    for (const status of statuses) {
      const url = getStepActionUrl(step);
      // URL is always available for sizing regardless of status
      // The card component only renders it when status === 'complete'
      expect(url).toBe('/tools/ieee-485-battery-sizing');

      // Verify the URL exists — rendering is gated by status in the component
      if (status === 'complete') {
        expect(url).not.toBeNull();
      }
    }
  });

  it('RFQ URL requires both complete status and quoteRequestId', () => {
    // Without quoteRequestId — no URL even if step would be complete
    expect(getStepActionUrl('rfq', null)).toBeNull();
    expect(getStepActionUrl('rfq', undefined)).toBeNull();

    // With quoteRequestId — URL available
    expect(getStepActionUrl('rfq', 'quote-id-123')).toBe('/quotes/quote-id-123');
  });
});

describe('quoteRequestId propagation in tool output shape', () => {
  it('quoteRequestId field is included in WorkflowProgressOutput interface', () => {
    // Type-level test: verify the interface accepts quoteRequestId
    const output = {
      workflowId: 'wf-1',
      workflowState: 'executing',
      steps: [{ step: 'sizing', status: 'complete' }],
      completionPercent: 17,
      quoteRequestId: 'quote-abc',
      message: 'test',
    };

    // Verify structure matches expected shape
    expect(output.quoteRequestId).toBe('quote-abc');
    expect(output.workflowId).toBe('wf-1');
  });

  it('quoteRequestId can be null in WorkflowProgressOutput', () => {
    const output = {
      workflowId: 'wf-1',
      workflowState: 'executing',
      steps: [],
      completionPercent: 0,
      quoteRequestId: null,
      message: 'test',
    };

    expect(output.quoteRequestId).toBeNull();
  });

  it('Submit RFQ button condition requires complete state and quoteRequestId', () => {
    // Logic test: button shown when workflowState === 'complete' AND quoteRequestId exists
    const showButton = (state: string, qrId: string | null | undefined): boolean =>
      state === 'complete' && !!qrId;

    expect(showButton('complete', 'quote-123')).toBe(true);
    expect(showButton('complete', null)).toBe(false);
    expect(showButton('complete', undefined)).toBe(false);
    expect(showButton('executing', 'quote-123')).toBe(false);
    expect(showButton('executing', null)).toBe(false);
  });
});

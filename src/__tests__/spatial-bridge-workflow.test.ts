/**
 * Tests for spatial-bridge.ts — EBATT-051 Sprint 3.
 * Pure mapping function tests for workflow state → 3D designer form values.
 */
import { describe, it, expect } from 'vitest';
import {
  mapWorkflowToRoomConfig,
  formatSpatialResultSummary,
  type RoomConfigFormValues,
} from '@/lib/project-workflow/spatial-bridge';
import type { WorkflowPageState } from '@/hooks/useWorkflowState';

function makeState(overrides: Partial<WorkflowPageState> = {}): WorkflowPageState {
  return {
    workflowId: 'test-wf-1',
    workflowState: 'executing',
    inputParams: null,
    stepStatus: 'ready',
    requirements: null,
    progress: { total: 6, completed: 2, pending: 3, ready: 1 },
    completedDeliverables: [],
    steps: [],
    quoteRequestId: null,
    ...overrides,
  };
}

describe('mapWorkflowToRoomConfig', () => {
  it('returns null when state has no inputParams and no requirements', () => {
    const result = mapWorkflowToRoomConfig(makeState());
    expect(result).toBeNull();
  });

  it('returns null when inputParams and requirements are both empty objects', () => {
    const result = mapWorkflowToRoomConfig(makeState({
      inputParams: {},
      requirements: {},
    }));
    expect(result).toBeNull();
  });

  it('maps full inputParams from spatial step correctly', () => {
    const result = mapWorkflowToRoomConfig(makeState({
      inputParams: {
        room: { length: 8, width: 5, height: 3.5 },
        batteryWidth: 0.6,   // meters
        batteryDepth: 0.4,   // meters
        batteryHeight: 1.8,  // meters
        batteryCount: 16,
        systemVoltage: 125,
      },
    }));

    expect(result).not.toBeNull();
    const r = result as RoomConfigFormValues;
    expect(r.roomLength).toBe('8');
    expect(r.roomWidth).toBe('5');
    expect(r.roomHeight).toBe('3.5');
    expect(r.batteryWidth).toBe('600');   // 0.6 * 1000
    expect(r.batteryDepth).toBe('400');   // 0.4 * 1000
    expect(r.batteryHeight).toBe('1800'); // 1.8 * 1000
    expect(r.batteryCount).toBe('16');
    expect(r.systemVoltage).toBe(125);
    expect(r.terminalClearance).toBe('180');
  });

  it('falls back to requirements for room dimensions and systemVoltage', () => {
    const result = mapWorkflowToRoomConfig(makeState({
      inputParams: null,
      requirements: {
        roomDimensions: { length: 10, width: 6, height: 4 },
        systemVoltage: 250,
      },
    }));

    expect(result).not.toBeNull();
    const r = result as RoomConfigFormValues;
    expect(r.roomLength).toBe('10');
    expect(r.roomWidth).toBe('6');
    expect(r.roomHeight).toBe('4');
    expect(r.systemVoltage).toBe(250);
    // Battery dimensions should use defaults when not in requirements
    expect(r.batteryWidth).toBe('200');
    expect(r.batteryDepth).toBe('500');
    expect(r.batteryHeight).toBe('200');
  });

  it('uses inputParams room over requirements room when both exist', () => {
    const result = mapWorkflowToRoomConfig(makeState({
      inputParams: {
        room: { length: 7, width: 3, height: 2.8 },
      },
      requirements: {
        roomDimensions: { length: 10, width: 6, height: 4 },
      },
    }));

    expect(result).not.toBeNull();
    const r = result as RoomConfigFormValues;
    expect(r.roomLength).toBe('7');
    expect(r.roomWidth).toBe('3');
    expect(r.roomHeight).toBe('2.8');
  });

  it('uses dcVoltage as fallback for systemVoltage', () => {
    const result = mapWorkflowToRoomConfig(makeState({
      requirements: {
        dcVoltage: 480,
        roomDimensions: { length: 5, width: 4, height: 3 },
      },
    }));

    expect(result).not.toBeNull();
    expect(result!.systemVoltage).toBe(480);
  });

  it('returns defaults for missing fields', () => {
    const result = mapWorkflowToRoomConfig(makeState({
      inputParams: {
        batteryCount: 30,
      },
    }));

    expect(result).not.toBeNull();
    const r = result as RoomConfigFormValues;
    expect(r.roomLength).toBe('6');
    expect(r.roomWidth).toBe('4');
    expect(r.roomHeight).toBe('3');
    expect(r.batteryWidth).toBe('200');
    expect(r.batteryDepth).toBe('500');
    expect(r.batteryHeight).toBe('200');
    expect(r.batteryCount).toBe('30');
    expect(r.systemVoltage).toBe(48);
    expect(r.terminalClearance).toBe('180');
  });

  it('converts battery dimensions from meters to mm correctly', () => {
    const result = mapWorkflowToRoomConfig(makeState({
      inputParams: {
        batteryWidth: 0.137,
        batteryDepth: 0.228,
        batteryHeight: 0.213,
        batteryCount: 8,
      },
    }));

    expect(result).not.toBeNull();
    const r = result as RoomConfigFormValues;
    expect(r.batteryWidth).toBe('137');
    expect(r.batteryDepth).toBe('228');
    expect(r.batteryHeight).toBe('213');
  });

  it('handles zero battery dimensions by using defaults', () => {
    const result = mapWorkflowToRoomConfig(makeState({
      inputParams: {
        batteryWidth: 0,
        batteryDepth: 0,
        batteryHeight: 0,
        batteryCount: 12,
      },
    }));

    expect(result).not.toBeNull();
    const r = result as RoomConfigFormValues;
    expect(r.batteryWidth).toBe('200');
    expect(r.batteryDepth).toBe('500');
    expect(r.batteryHeight).toBe('200');
  });

  it('handles negative battery dimensions by using defaults', () => {
    const result = mapWorkflowToRoomConfig(makeState({
      inputParams: {
        batteryWidth: -0.5,
        batteryCount: 12,
      },
    }));

    expect(result).not.toBeNull();
    expect(result!.batteryWidth).toBe('200');
  });

  it('handles systemVoltage of 0 by using default', () => {
    const result = mapWorkflowToRoomConfig(makeState({
      inputParams: {
        systemVoltage: 0,
        batteryCount: 10,
      },
    }));

    expect(result).not.toBeNull();
    expect(result!.systemVoltage).toBe(48);
  });

  it('handles string number values in inputParams', () => {
    const result = mapWorkflowToRoomConfig(makeState({
      inputParams: {
        room: { length: '8', width: '5', height: '3.5' },
        batteryWidth: '0.6',
        batteryCount: '16',
        systemVoltage: '125',
      },
    }));

    expect(result).not.toBeNull();
    const r = result as RoomConfigFormValues;
    expect(r.roomLength).toBe('8');
    expect(r.roomWidth).toBe('5');
    expect(r.batteryWidth).toBe('600');
    expect(r.batteryCount).toBe('16');
    expect(r.systemVoltage).toBe(125);
  });

  it('returns systemVoltage as number type', () => {
    const result = mapWorkflowToRoomConfig(makeState({
      inputParams: { batteryCount: 8, systemVoltage: 48 },
    }));

    expect(result).not.toBeNull();
    expect(typeof result!.systemVoltage).toBe('number');
  });

  it('partial requirements with only roomDimensions returns form values', () => {
    const result = mapWorkflowToRoomConfig(makeState({
      requirements: {
        roomDimensions: { length: 12 },
      },
    }));

    expect(result).not.toBeNull();
    expect(result!.roomLength).toBe('12');
  });
});

describe('formatSpatialResultSummary', () => {
  it('returns summary with best candidate info', () => {
    const result = formatSpatialResultSummary({
      bestCandidate: {
        arrangement: 'row',
        rackCount: 4,
        isValid: true,
        scores: { composite: 0.85 },
      },
      candidates: [{}, {}, {}],
    });

    expect(result).toBe('4 racks, row layout, compliance: pass, score: 85%');
  });

  it('handles failing compliance', () => {
    const result = formatSpatialResultSummary({
      bestCandidate: {
        arrangement: 'grid',
        rackCount: 2,
        isValid: false,
        scores: { composite: 0.42 },
      },
    });

    expect(result).toBe('2 racks, grid layout, compliance: fail, score: 42%');
  });

  it('handles missing bestCandidate with candidate count', () => {
    const result = formatSpatialResultSummary({
      candidates: [{}, {}],
    });

    expect(result).toContain('layout candidate(s) generated');
  });

  it('handles no candidates', () => {
    const result = formatSpatialResultSummary({});
    expect(result).toBe('No valid layout found');
  });

  it('handles bestCandidate without scores', () => {
    const result = formatSpatialResultSummary({
      bestCandidate: {
        arrangement: 'single',
        rackCount: 1,
        isValid: true,
      },
    });

    expect(result).toBe('1 racks, single layout, compliance: pass');
  });

  it('handles bestCandidate with zero composite score', () => {
    const result = formatSpatialResultSummary({
      bestCandidate: {
        arrangement: 'row',
        rackCount: 3,
        isValid: false,
        scores: { composite: 0 },
      },
    });

    expect(result).toBe('3 racks, row layout, compliance: fail, score: 0%');
  });

  it('rounds composite score to nearest integer', () => {
    const result = formatSpatialResultSummary({
      bestCandidate: {
        arrangement: 'grid',
        rackCount: 5,
        isValid: true,
        scores: { composite: 0.7749 },
      },
    });

    expect(result).toContain('score: 77%');
  });
});

describe('RoomLayout3DClient workflow integration shape', () => {
  it('RoomConfigFormValues matches FormState shape for string fields', () => {
    const config = mapWorkflowToRoomConfig(makeState({
      inputParams: {
        room: { length: 5, width: 4, height: 3 },
        batteryWidth: 0.137,
        batteryDepth: 0.228,
        batteryHeight: 0.213,
        batteryCount: 8,
        systemVoltage: 48,
      },
    }));

    expect(config).not.toBeNull();
    const c = config as RoomConfigFormValues;

    // All room/battery fields are strings (matching FormState)
    expect(typeof c.roomLength).toBe('string');
    expect(typeof c.roomWidth).toBe('string');
    expect(typeof c.roomHeight).toBe('string');
    expect(typeof c.batteryWidth).toBe('string');
    expect(typeof c.batteryDepth).toBe('string');
    expect(typeof c.batteryHeight).toBe('string');
    expect(typeof c.batteryCount).toBe('string');
    expect(typeof c.terminalClearance).toBe('string');
    // systemVoltage is number (matching FormState)
    expect(typeof c.systemVoltage).toBe('number');
  });

  it('returned values are valid for HTML number inputs', () => {
    const config = mapWorkflowToRoomConfig(makeState({
      inputParams: {
        room: { length: 8.5, width: 5.2, height: 3.1 },
        batteryWidth: 0.6,
        batteryCount: 24,
      },
    }));

    expect(config).not.toBeNull();
    const c = config as RoomConfigFormValues;

    // All string values should be parseable as numbers
    expect(parseFloat(c.roomLength)).toBe(8.5);
    expect(parseFloat(c.roomWidth)).toBe(5.2);
    expect(parseInt(c.batteryWidth, 10)).toBe(600);
    expect(parseInt(c.batteryCount, 10)).toBe(24);
  });
});

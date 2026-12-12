/**
 * Tests for calculator-bridge.ts (EBATT-051 Sprint 2).
 * Pure mapping functions: workflow state → calculator form values.
 */
import { describe, it, expect } from 'vitest';
import {
  mapWorkflowToIEEE485Inputs,
  mapWorkflowToH2VentingInputs,
} from '../lib/project-workflow/calculator-bridge';
import type { WorkflowPageState } from '../hooks/useWorkflowState';

/** Helper to build a minimal WorkflowPageState for testing. */
function makeState(overrides: Partial<WorkflowPageState> = {}): WorkflowPageState {
  return {
    workflowId: 'test-wf-1',
    workflowState: 'executing',
    inputParams: null,
    stepStatus: 'ready',
    requirements: null,
    progress: { total: 6, completed: 0, pending: 5, ready: 1 },
    completedDeliverables: [],
    steps: [],
    quoteRequestId: null,
    ...overrides,
  };
}

// =====================================================================
// mapWorkflowToIEEE485Inputs
// =====================================================================
describe('mapWorkflowToIEEE485Inputs', () => {
  it('returns null when inputParams is null', () => {
    const state = makeState({ inputParams: null });
    expect(mapWorkflowToIEEE485Inputs(state)).toBeNull();
  });

  it('returns null when inputParams has no usable fields', () => {
    const state = makeState({ inputParams: {} });
    expect(mapWorkflowToIEEE485Inputs(state)).toBeNull();
  });

  it('maps all fields from valid inputParams', () => {
    const state = makeState({
      inputParams: {
        batteryType: 'vrla',
        systemVoltage: 125,
        temperature: 30,
        designMargin: 1.25,
        loads: [{ duration: 60, current: 50, description: 'UPS' }],
      },
    });
    const result = mapWorkflowToIEEE485Inputs(state);
    expect(result).toEqual({
      batteryType: 'vrla',
      systemVoltage: '125',
      temperature: '30',
      designMargin: '1.25',
      loads: [{ duration: 60, current: 50, description: 'UPS' }],
    });
  });

  it('converts numeric fields to strings', () => {
    const state = makeState({
      inputParams: {
        systemVoltage: 48,
        temperature: 25,
        designMargin: 1.15,
      },
    });
    const result = mapWorkflowToIEEE485Inputs(state);
    expect(result).not.toBeNull();
    expect(result!.systemVoltage).toBe('48');
    expect(result!.temperature).toBe('25');
    expect(result!.designMargin).toBe('1.15');
  });

  it('uses defaults for missing fields', () => {
    const state = makeState({
      inputParams: { batteryType: 'vla' },
    });
    const result = mapWorkflowToIEEE485Inputs(state);
    expect(result).not.toBeNull();
    expect(result!.batteryType).toBe('vla');
    expect(result!.systemVoltage).toBe('48');
    expect(result!.temperature).toBe('25');
    expect(result!.designMargin).toBe('1.15');
    expect(result!.loads).toEqual([]);
  });

  it('handles zero values correctly', () => {
    const state = makeState({
      inputParams: { systemVoltage: 0, temperature: 0, designMargin: 0 },
    });
    const result = mapWorkflowToIEEE485Inputs(state);
    expect(result).not.toBeNull();
    expect(result!.systemVoltage).toBe('0');
    expect(result!.temperature).toBe('0');
    expect(result!.designMargin).toBe('0');
  });

  it('handles string systemVoltage in inputParams', () => {
    const state = makeState({
      inputParams: { systemVoltage: '125' },
    });
    const result = mapWorkflowToIEEE485Inputs(state);
    expect(result).not.toBeNull();
    expect(result!.systemVoltage).toBe('125');
  });

  it('returns empty loads array when loads is not an array', () => {
    const state = makeState({
      inputParams: { batteryType: 'vrla', loads: 'not-an-array' },
    });
    const result = mapWorkflowToIEEE485Inputs(state);
    expect(result).not.toBeNull();
    expect(result!.loads).toEqual([]);
  });

  it('passes through loads array when present', () => {
    const loads = [
      { duration: 1, current: 200, description: 'Momentary' },
      { duration: 60, current: 50, description: 'Continuous' },
    ];
    const state = makeState({
      inputParams: { loads },
    });
    const result = mapWorkflowToIEEE485Inputs(state);
    expect(result).not.toBeNull();
    expect(result!.loads).toHaveLength(2);
    expect(result!.loads[0].current).toBe(200);
  });

  it('handles empty loads array', () => {
    const state = makeState({
      inputParams: { batteryType: 'vrla', loads: [] },
    });
    const result = mapWorkflowToIEEE485Inputs(state);
    expect(result).not.toBeNull();
    expect(result!.loads).toEqual([]);
  });

  it('ignores non-string batteryType', () => {
    const state = makeState({
      inputParams: { batteryType: 123, systemVoltage: 48 },
    });
    const result = mapWorkflowToIEEE485Inputs(state);
    expect(result).not.toBeNull();
    expect(result!.batteryType).toBe('vrla'); // fallback default
  });
});

// =====================================================================
// mapWorkflowToH2VentingInputs
// =====================================================================
describe('mapWorkflowToH2VentingInputs', () => {
  it('returns null when requirements is null', () => {
    const state = makeState({ requirements: null });
    expect(mapWorkflowToH2VentingInputs(state)).toBeNull();
  });

  it('returns null when requirements has no usable fields', () => {
    const state = makeState({ requirements: {} });
    expect(mapWorkflowToH2VentingInputs(state)).toBeNull();
  });

  it('maps VRLA chemistry correctly', () => {
    const state = makeState({
      requirements: {
        chemistry: 'VRLA',
        systemVoltage: 48,
        capacityAh: 200,
        roomDimensions: { length: 6, width: 5, height: 3.5 },
      },
    });
    const result = mapWorkflowToH2VentingInputs(state);
    expect(result).not.toBeNull();
    expect(result!.batteryType).toBe('VRLA');
    expect(result!.numCells).toBe('24'); // 48V / 2.0V per cell
    expect(result!.batteryCapacity).toBe('200');
    expect(result!.length).toBe('6');
    expect(result!.width).toBe('5');
    expect(result!.height).toBe('3.5');
  });

  it('maps VLA/flooded chemistry', () => {
    const state = makeState({
      requirements: { chemistry: 'flooded' },
    });
    const result = mapWorkflowToH2VentingInputs(state);
    expect(result).not.toBeNull();
    expect(result!.batteryType).toBe('VLA');
  });

  it('maps AGM chemistry to VRLA', () => {
    const state = makeState({
      requirements: { chemistry: 'AGM' },
    });
    const result = mapWorkflowToH2VentingInputs(state);
    expect(result).not.toBeNull();
    expect(result!.batteryType).toBe('VRLA');
  });

  it('maps GEL chemistry to VRLA', () => {
    const state = makeState({
      requirements: { chemistry: 'Gel' },
    });
    const result = mapWorkflowToH2VentingInputs(state);
    expect(result).not.toBeNull();
    expect(result!.batteryType).toBe('VRLA');
  });

  it('maps LiFePO4 chemistry', () => {
    const state = makeState({
      requirements: { chemistry: 'LiFePO4', systemVoltage: 48 },
    });
    const result = mapWorkflowToH2VentingInputs(state);
    expect(result).not.toBeNull();
    expect(result!.batteryType).toBe('LiFePO4');
    expect(result!.numCells).toBe('15'); // 48V / 3.2V per cell
  });

  it('maps NiCd chemistry', () => {
    const state = makeState({
      requirements: { chemistry: 'NiCd', systemVoltage: 48 },
    });
    const result = mapWorkflowToH2VentingInputs(state);
    expect(result).not.toBeNull();
    expect(result!.batteryType).toBe('NiCd');
    expect(result!.numCells).toBe('40'); // 48V / 1.2V per cell
  });

  it('derives numCells from systemVoltage and chemistry', () => {
    const state = makeState({
      requirements: { chemistry: 'VRLA', systemVoltage: 125 },
    });
    const result = mapWorkflowToH2VentingInputs(state);
    expect(result).not.toBeNull();
    expect(result!.numCells).toBe('63'); // Math.round(125 / 2.0)
  });

  it('uses dcVoltage as fallback for systemVoltage', () => {
    const state = makeState({
      requirements: { chemistry: 'VRLA', dcVoltage: 110 },
    });
    const result = mapWorkflowToH2VentingInputs(state);
    expect(result).not.toBeNull();
    expect(result!.numCells).toBe('55'); // Math.round(110 / 2.0)
  });

  it('uses requirements.numCells when voltage not available', () => {
    const state = makeState({
      requirements: { chemistry: 'VRLA', numCells: 60 },
    });
    const result = mapWorkflowToH2VentingInputs(state);
    expect(result).not.toBeNull();
    expect(result!.numCells).toBe('60');
  });

  it('uses defaults for missing room dimensions', () => {
    const state = makeState({
      requirements: { chemistry: 'VRLA' },
    });
    const result = mapWorkflowToH2VentingInputs(state);
    expect(result).not.toBeNull();
    expect(result!.length).toBe('5');
    expect(result!.width).toBe('4');
    expect(result!.height).toBe('3');
  });

  it('uses defaults for capacity when not provided', () => {
    const state = makeState({
      requirements: { chemistry: 'VRLA' },
    });
    const result = mapWorkflowToH2VentingInputs(state);
    expect(result).not.toBeNull();
    expect(result!.batteryCapacity).toBe('100');
  });

  it('maps lithium alias to LiFePO4', () => {
    const state = makeState({
      requirements: { chemistry: 'lithium' },
    });
    const result = mapWorkflowToH2VentingInputs(state);
    expect(result).not.toBeNull();
    expect(result!.batteryType).toBe('LiFePO4');
  });

  it('maps LFP alias to LiFePO4', () => {
    const state = makeState({
      requirements: { chemistry: 'LFP' },
    });
    const result = mapWorkflowToH2VentingInputs(state);
    expect(result).not.toBeNull();
    expect(result!.batteryType).toBe('LiFePO4');
  });

  it('maps NICAD alias to NiCd', () => {
    const state = makeState({
      requirements: { chemistry: 'NiCad' },
    });
    const result = mapWorkflowToH2VentingInputs(state);
    expect(result).not.toBeNull();
    expect(result!.batteryType).toBe('NiCd');
  });

  it('maps wet cell alias to VLA', () => {
    const state = makeState({
      requirements: { chemistry: 'wet cell' },
    });
    const result = mapWorkflowToH2VentingInputs(state);
    expect(result).not.toBeNull();
    expect(result!.batteryType).toBe('VLA');
  });

  it('handles unknown chemistry gracefully', () => {
    const state = makeState({
      requirements: { chemistry: 'unknown-chemistry', capacityAh: 150 },
    });
    const result = mapWorkflowToH2VentingInputs(state);
    expect(result).not.toBeNull();
    expect(result!.batteryType).toBe('VRLA'); // fallback default
    expect(result!.batteryCapacity).toBe('150');
  });

  it('handles partial room dimensions', () => {
    const state = makeState({
      requirements: {
        chemistry: 'VRLA',
        roomDimensions: { length: 10 },
      },
    });
    const result = mapWorkflowToH2VentingInputs(state);
    expect(result).not.toBeNull();
    expect(result!.length).toBe('10');
    expect(result!.width).toBe('4'); // default
    expect(result!.height).toBe('3'); // default
  });
});

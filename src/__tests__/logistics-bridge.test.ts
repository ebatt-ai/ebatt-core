/**
 * Tests for logistics-bridge.ts — pure mapping functions for logistics engine.
 * EBATT-051 Sprint 5.
 */
import { describe, it, expect } from 'vitest';
import {
  mapWorkflowToLogisticsInput,
  formatLogisticsResultSummary,
  normalizeChemistry,
} from '../lib/project-workflow/logistics-bridge';
import type { ProjectWorkflow } from '../lib/project-workflow/schemas';

/** Helper to create a minimal ProjectWorkflow for testing. */
function makeWorkflow(overrides: Partial<ProjectWorkflow> = {}): ProjectWorkflow {
  return {
    id: 'wf-1',
    userId: 'u-1',
    projectType: null,
    requirements: null,
    selectedBatteryId: null,
    selectedBatterySource: null,
    workflowState: 'executing',
    steps: [],
    sizingResult: null,
    spatialResult: null,
    quoteRequestId: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe('normalizeChemistry', () => {
  it('normalizes vrla variants', () => {
    expect(normalizeChemistry('vrla')).toBe('VRLA');
    expect(normalizeChemistry('AGM')).toBe('VRLA');
    expect(normalizeChemistry('gel')).toBe('VRLA');
    expect(normalizeChemistry('Sealed Lead Acid')).toBe('VRLA');
    expect(normalizeChemistry('SLA')).toBe('VRLA');
  });

  it('normalizes vla variants', () => {
    expect(normalizeChemistry('vla')).toBe('VLA');
    expect(normalizeChemistry('flooded')).toBe('VLA');
    expect(normalizeChemistry('Flooded Lead Acid')).toBe('VLA');
  });

  it('normalizes lifepo4 variants', () => {
    expect(normalizeChemistry('lifepo4')).toBe('LiFePO4');
    expect(normalizeChemistry('LFP')).toBe('LiFePO4');
    expect(normalizeChemistry('lithium')).toBe('LiFePO4');
    expect(normalizeChemistry('Lithium Iron Phosphate')).toBe('LiFePO4');
  });

  it('normalizes nicd variants', () => {
    expect(normalizeChemistry('nicd')).toBe('NiCd');
    expect(normalizeChemistry('nicad')).toBe('NiCd');
    expect(normalizeChemistry('Nickel Cadmium')).toBe('NiCd');
  });

  it('normalizes li-ion variants', () => {
    expect(normalizeChemistry('nmc')).toBe('Li-ion NMC');
    expect(normalizeChemistry('nca')).toBe('Li-ion NCA');
    expect(normalizeChemistry('lto')).toBe('LTO');
  });

  it('returns null for unknown chemistry', () => {
    expect(normalizeChemistry('unknown')).toBeNull();
    expect(normalizeChemistry('')).toBeNull();
  });

  it('trims whitespace', () => {
    expect(normalizeChemistry('  vrla  ')).toBe('VRLA');
  });
});

describe('mapWorkflowToLogisticsInput', () => {
  it('returns null when no requirements', () => {
    const wf = makeWorkflow();
    expect(mapWorkflowToLogisticsInput(wf)).toBeNull();
  });

  it('returns null when requirements have no chemistry', () => {
    const wf = makeWorkflow({ requirements: { systemVoltage: 48 } });
    expect(mapWorkflowToLogisticsInput(wf)).toBeNull();
  });

  it('normalizes chemistry string', () => {
    const wf = makeWorkflow({ requirements: { chemistry: 'agm' } });
    const result = mapWorkflowToLogisticsInput(wf);
    expect(result!.chemistry).toBe('VRLA');
  });

  it('uppercases unknown chemistry as fallback', () => {
    const wf = makeWorkflow({ requirements: { chemistry: 'custom_type' } });
    const result = mapWorkflowToLogisticsInput(wf);
    expect(result!.chemistry).toBe('CUSTOM_TYPE');
  });

  it('uses dimensions from sizing result batteryData', () => {
    const wf = makeWorkflow({
      requirements: { chemistry: 'VRLA' },
      sizingResult: {
        batteryData: { length_mm: 500, width_mm: 200, height_mm: 300 },
      },
    });
    const result = mapWorkflowToLogisticsInput(wf);
    expect(result!.batteryDimensions).toEqual({
      lengthMm: 500, widthMm: 200, heightMm: 300,
    });
    expect(result!.dimensionsEstimated).toBeUndefined();
  });

  it('falls back to requirements batteryDimensions', () => {
    const wf = makeWorkflow({
      requirements: {
        chemistry: 'VRLA',
        batteryDimensions: { lengthMm: 400, widthMm: 150, heightMm: 250 },
      },
    });
    const result = mapWorkflowToLogisticsInput(wf);
    expect(result!.batteryDimensions).toEqual({
      lengthMm: 400, widthMm: 150, heightMm: 250,
    });
    expect(result!.dimensionsEstimated).toBeUndefined();
  });

  it('uses chemistry-based default dimensions when none available (Fallback B)', () => {
    const wf = makeWorkflow({ requirements: { chemistry: 'LiFePO4' } });
    const result = mapWorkflowToLogisticsInput(wf);
    expect(result!.batteryDimensions).toEqual({
      lengthMm: 280, widthMm: 168, heightMm: 210,
    });
    expect(result!.dimensionsEstimated).toBe(true);
  });

  it('uses universal fallback dimensions for unknown chemistry', () => {
    const wf = makeWorkflow({ requirements: { chemistry: 'exotic_chem' } });
    const result = mapWorkflowToLogisticsInput(wf);
    expect(result!.batteryDimensions).toEqual({
      lengthMm: 400, widthMm: 200, heightMm: 250,
    });
    expect(result!.dimensionsEstimated).toBe(true);
  });

  it('skips sizing dimensions with zero values', () => {
    const wf = makeWorkflow({
      requirements: { chemistry: 'VRLA' },
      sizingResult: {
        batteryData: { length_mm: 0, width_mm: 200, height_mm: 300 },
      },
    });
    const result = mapWorkflowToLogisticsInput(wf);
    // Should fall back to chemistry defaults since sizing has zero
    expect(result!.dimensionsEstimated).toBe(true);
  });

  it('uses batteryWeightKg from requirements', () => {
    const wf = makeWorkflow({
      requirements: { chemistry: 'VRLA', batteryWeightKg: 45 },
    });
    const result = mapWorkflowToLogisticsInput(wf);
    expect(result!.batteryWeightKg).toBe(45);
  });

  it('uses chemistry-based default weight when not in requirements', () => {
    const wf = makeWorkflow({ requirements: { chemistry: 'LiFePO4' } });
    const result = mapWorkflowToLogisticsInput(wf);
    expect(result!.batteryWeightKg).toBe(12);
  });

  // EBATT-663 T12 (D3): the default weight is flagged; a supplied weight is not.
  it('flags the chemistry default weight (EBATT-663 T12)', () => {
    const estimated = mapWorkflowToLogisticsInput(
      makeWorkflow({ requirements: { chemistry: 'LiFePO4' } }),
    );
    expect(estimated!.batteryWeightKg).toBe(12);
    expect(estimated!.weightEstimated).toBe(true);

    const supplied = mapWorkflowToLogisticsInput(
      makeWorkflow({ requirements: { chemistry: 'LiFePO4', batteryWeightKg: 45 } }),
    );
    expect(supplied!.batteryWeightKg).toBe(45);
    expect(supplied!.weightEstimated).toBeUndefined();
  });

  it('uses universal default weight for unknown chemistry', () => {
    const wf = makeWorkflow({ requirements: { chemistry: 'exotic' } });
    const result = mapWorkflowToLogisticsInput(wf);
    expect(result!.batteryWeightKg).toBe(20);
  });

  it('extracts quantity from requirements', () => {
    const wf = makeWorkflow({
      requirements: { chemistry: 'VRLA', quantity: 100 },
    });
    const result = mapWorkflowToLogisticsInput(wf);
    expect(result!.quantity).toBe(100);
  });

  it('falls back to numberOfCells from sizing result', () => {
    const wf = makeWorkflow({
      requirements: { chemistry: 'VRLA' },
      sizingResult: { numberOfCells: 60 },
    });
    const result = mapWorkflowToLogisticsInput(wf);
    expect(result!.quantity).toBe(60);
  });

  it('falls back to minimumCells from sizing result', () => {
    const wf = makeWorkflow({
      requirements: { chemistry: 'VRLA' },
      sizingResult: { minimumCells: 24 },
    });
    const result = mapWorkflowToLogisticsInput(wf);
    expect(result!.quantity).toBe(24);
  });

  it('defaults quantity to 1 when nothing available', () => {
    const wf = makeWorkflow({ requirements: { chemistry: 'VRLA' } });
    const result = mapWorkflowToLogisticsInput(wf);
    expect(result!.quantity).toBe(1);
  });

  // EBATT-663 T13 (D3): only the literal quantity 1 is an estimate.
  it('flags only the literal quantity 1 (EBATT-663 T13)', () => {
    const none = mapWorkflowToLogisticsInput(
      makeWorkflow({ requirements: { chemistry: 'VRLA' } }),
    );
    expect(none!.quantity).toBe(1);
    expect(none!.quantityEstimated).toBe(true);

    const supplied = mapWorkflowToLogisticsInput(
      makeWorkflow({ requirements: { chemistry: 'VRLA', quantity: 100 } }),
    );
    expect(supplied!.quantity).toBe(100);
    expect(supplied!.quantityEstimated).toBeUndefined();

    const sized = mapWorkflowToLogisticsInput(
      makeWorkflow({
        requirements: { chemistry: 'VRLA' },
        sizingResult: { numberOfCells: 60 },
      }),
    );
    expect(sized!.quantity).toBe(60);
    expect(sized!.quantityEstimated).toBeUndefined();
  });

  it('passes through originCountry and destinationCountry', () => {
    const wf = makeWorkflow({ requirements: { chemistry: 'VRLA' } });
    const result = mapWorkflowToLogisticsInput(wf, 'CN', 'US');
    expect(result!.originCountry).toBe('CN');
    expect(result!.destinationCountry).toBe('US');
  });

  it('omits country fields when not provided', () => {
    const wf = makeWorkflow({ requirements: { chemistry: 'VRLA' } });
    const result = mapWorkflowToLogisticsInput(wf);
    expect(result!.originCountry).toBeUndefined();
    expect(result!.destinationCountry).toBeUndefined();
  });

  it('handles empty string country as undefined', () => {
    const wf = makeWorkflow({ requirements: { chemistry: 'VRLA' } });
    const result = mapWorkflowToLogisticsInput(wf, '', '');
    expect(result!.originCountry).toBeUndefined();
    expect(result!.destinationCountry).toBeUndefined();
  });

  it('extracts all fields from full workflow data', () => {
    const wf = makeWorkflow({
      requirements: {
        chemistry: 'NiCd',
        batteryWeightKg: 25,
        quantity: 50,
      },
      sizingResult: {
        batteryData: { length_mm: 350, width_mm: 170, height_mm: 250 },
        numberOfCells: 40,
      },
    });
    const result = mapWorkflowToLogisticsInput(wf, 'DE', 'AE');
    expect(result).toEqual({
      chemistry: 'NiCd',
      batteryDimensions: { lengthMm: 350, widthMm: 170, heightMm: 250 },
      batteryWeightKg: 25,
      quantity: 50,
      originCountry: 'DE',
      destinationCountry: 'AE',
    });
  });
});

describe('formatLogisticsResultSummary', () => {
  it('returns default message for empty result', () => {
    expect(formatLogisticsResultSummary({})).toBe('Logistics assessment completed');
  });

  it('includes UN number from hazmat', () => {
    const summary = formatLogisticsResultSummary({
      hazmat: { unNumber: '3480', hazardClass: '9' },
    });
    expect(summary).toContain('UN3480');
    expect(summary).toContain('Class 9');
  });

  it('includes container count and type', () => {
    const summary = formatLogisticsResultSummary({
      containerization: { containersRequired: 2, containerType: '40ft' },
    });
    expect(summary).toContain('2 containers');
    expect(summary).toContain('40ft');
  });

  it('uses singular for 1 container', () => {
    const summary = formatLogisticsResultSummary({
      containerization: { containersRequired: 1, containerType: '20ft' },
    });
    expect(summary).toContain('1 container');
    expect(summary).not.toContain('containers');
  });

  it('includes landed cost total', () => {
    const summary = formatLogisticsResultSummary({
      landedCost: { totalLandedCostUsd: 12500.5 },
    });
    expect(summary).toContain('$12,500.50');
  });

  it('formats full logistics result', () => {
    const summary = formatLogisticsResultSummary({
      hazmat: { unNumber: '3481', hazardClass: '9' },
      containerization: { containersRequired: 1, containerType: '20ft' },
      landedCost: { totalLandedCostUsd: 5000 },
    });
    expect(summary).toBe('UN3481, Class 9, 1 container, 20ft, $5,000.00');
  });

  it('says the landed cost is partial rather than printing a null total (EBATT-814)', () => {
    const summary = formatLogisticsResultSummary({
      hazmat: { unNumber: '3480', hazardClass: '8' },
      containerization: { containersRequired: 1, containerType: '20ft' },
      landedCost: { estimateComplete: false, totalLandedCostUsd: null },
    });
    expect(summary).toContain('landed cost partial');
    expect(summary).toContain('freight not estimated');
    expect(summary).not.toContain('$');
  });
});

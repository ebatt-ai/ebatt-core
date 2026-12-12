/**
 * EBATT-BUGFIX-3272: the deterministic post-extraction normaliser.
 * Pure arithmetic and formatting the extraction model must not do itself.
 */
import { describe, it, expect } from 'vitest';
import { normaliseExtractedParams } from '@/lib/project-documents/extraction-normalise';

describe('normaliseExtractedParams', () => {
  it('should overwrite the model amps with the exact watts/volts value', () => {
    const input = {
      systemVoltage: 108,
      totalContinuousLoadWatts: 2500,
      totalContinuousLoad: 23.1,
    };
    expect(normaliseExtractedParams(input).totalContinuousLoad).toBe(23.15);
  });

  it('should leave totalContinuousLoad untouched when there is no system voltage', () => {
    const input = { totalContinuousLoadWatts: 2500, totalContinuousLoad: 23.1 };
    expect(normaliseExtractedParams(input).totalContinuousLoad).toBe(23.1);
  });

  it('should delete a single-item acceptableChemistries and keep a multi-item list', () => {
    expect(normaliseExtractedParams({ acceptableChemistries: ['VRLA'] })).not.toHaveProperty(
      'acceptableChemistries',
    );
    expect(normaliseExtractedParams({ acceptableChemistries: ['VRLA', 'VLA'] }).acceptableChemistries).toEqual([
      'VRLA',
      'VLA',
    ]);
  });

  it('should return a new object and never mutate its input', () => {
    const input = {
      systemVoltage: 108,
      totalContinuousLoadWatts: 2500,
      totalContinuousLoad: 23.1,
      acceptableChemistries: ['VRLA'],
    };
    const out = normaliseExtractedParams(input);
    expect(out).not.toBe(input);
    expect(input.totalContinuousLoad).toBe(23.1);
    expect(input.acceptableChemistries).toEqual(['VRLA']);
    expect(out.totalContinuousLoad).toBe(23.15);
    expect(out).not.toHaveProperty('acceptableChemistries');
  });
});

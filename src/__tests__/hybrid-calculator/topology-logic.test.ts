import { describe, it, expect } from 'vitest';
import {
  getRequiredSections,
  detectHemisphere,
  isControlModeEnabled,
} from '@/lib/hybrid-calculator/form-types';
import { TopologyType } from '@/lib/hybrid-calculator/engine/types';

describe('getRequiredSections', () => {
  it('should return generator-only for GENERATOR_ONLY (1)', () => {
    const s = getRequiredSections(TopologyType.GENERATOR_ONLY);
    expect(s).toEqual({ pv: false, battery: false, generator: true });
  });

  it('should return pv+generator for PV_GENERATOR (2)', () => {
    const s = getRequiredSections(TopologyType.PV_GENERATOR);
    expect(s).toEqual({ pv: true, battery: false, generator: true });
  });

  it('should return pv+battery for PV_BATTERY (3)', () => {
    const s = getRequiredSections(TopologyType.PV_BATTERY);
    expect(s).toEqual({ pv: true, battery: true, generator: false });
  });

  it('should return all for PV_BATTERY_GENERATOR (4)', () => {
    const s = getRequiredSections(TopologyType.PV_BATTERY_GENERATOR);
    expect(s).toEqual({ pv: true, battery: true, generator: true });
  });

  it('should return none for null topology', () => {
    const s = getRequiredSections(null);
    expect(s).toEqual({ pv: false, battery: false, generator: false });
  });
});

describe('detectHemisphere', () => {
  it('should return north for positive latitude', () => {
    expect(detectHemisphere('25.5')).toBe('north');
  });

  it('should return south for negative latitude', () => {
    expect(detectHemisphere('-33.9')).toBe('south');
  });

  it('should return north for zero latitude (equator)', () => {
    expect(detectHemisphere('0')).toBe('north');
  });

  it('should return null for non-numeric input', () => {
    expect(detectHemisphere('')).toBeNull();
    expect(detectHemisphere('abc')).toBeNull();
  });
});

describe('isControlModeEnabled', () => {
  it('should return true only for PV_BATTERY_GENERATOR (4)', () => {
    expect(isControlModeEnabled(TopologyType.PV_BATTERY_GENERATOR)).toBe(true);
  });

  it('should return false for all other topologies', () => {
    expect(isControlModeEnabled(TopologyType.GENERATOR_ONLY)).toBe(false);
    expect(isControlModeEnabled(TopologyType.PV_GENERATOR)).toBe(false);
    expect(isControlModeEnabled(TopologyType.PV_BATTERY)).toBe(false);
  });

  it('should return false for null topology', () => {
    expect(isControlModeEnabled(null)).toBe(false);
  });
});

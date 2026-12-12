/**
 * Tests for EBATT-103 Sprint 1:
 * - useHybridForm hook extraction (logic tests via form-types)
 * - InputSummaryCards computeLoadStats + topology-conditional display
 * - ReviewRunStep simulation trigger flow
 * - convertFormToSimulationInput integration
 */

import { describe, it, expect } from 'vitest';
import {
  getRequiredSections,
  detectHemisphere,
  isControlModeEnabled,
} from '@/lib/hybrid-calculator/form-types';
import { createDefaultFormState } from '@/lib/hybrid-calculator/form-defaults';
import { convertFormToSimulationInput } from '@/lib/hybrid-calculator/input-converter';
import { computeLoadStats } from '@/components/hybrid/InputSummaryCards';
import type { TopologyType } from '@/lib/hybrid-calculator/engine/types';
import type { HybridFormState } from '@/lib/hybrid-calculator/form-types';

// ── computeLoadStats ──────────────────────────────────────────────────────

describe('computeLoadStats', () => {
  it('computes peak and average for default summer loads', () => {
    const defaultState = createDefaultFormState();
    const stats = computeLoadStats(defaultState.summerLoads);
    expect(parseFloat(stats.peak)).toBeGreaterThan(0);
    expect(parseFloat(stats.average)).toBeGreaterThan(0);
    expect(parseFloat(stats.peak)).toBeGreaterThanOrEqual(parseFloat(stats.average));
  });

  it('returns zeros for empty array', () => {
    const stats = computeLoadStats([]);
    expect(stats.peak).toBe('0');
    expect(stats.average).toBe('0');
  });

  it('handles single value', () => {
    const stats = computeLoadStats(['42.5']);
    expect(stats.peak).toBe('42.5');
    expect(stats.average).toBe('42.5');
  });

  it('ignores NaN entries', () => {
    const stats = computeLoadStats(['10', 'abc', '20']);
    expect(stats.peak).toBe('20.0');
    expect(stats.average).toBe('15.0');
  });

  it('correctly identifies peak from known values', () => {
    const stats = computeLoadStats(['10', '50', '30']);
    expect(stats.peak).toBe('50.0');
    expect(stats.average).toBe('30.0');
  });
});

// ── Topology-conditional sections for InputSummaryCards ────────────────────

describe('InputSummaryCards topology-conditional display', () => {
  it('shows no component cards for null topology', () => {
    const sections = getRequiredSections(null);
    expect(sections.pv).toBe(false);
    expect(sections.battery).toBe(false);
    expect(sections.generator).toBe(false);
  });

  it('shows generator card only for topology 1', () => {
    const sections = getRequiredSections(1 as TopologyType);
    expect(sections.pv).toBe(false);
    expect(sections.battery).toBe(false);
    expect(sections.generator).toBe(true);
  });

  it('shows PV + generator cards for topology 2', () => {
    const sections = getRequiredSections(2 as TopologyType);
    expect(sections.pv).toBe(true);
    expect(sections.battery).toBe(false);
    expect(sections.generator).toBe(true);
  });

  it('shows PV + battery cards for topology 3', () => {
    const sections = getRequiredSections(3 as TopologyType);
    expect(sections.pv).toBe(true);
    expect(sections.battery).toBe(true);
    expect(sections.generator).toBe(false);
  });

  it('shows all component cards for topology 4', () => {
    const sections = getRequiredSections(4 as TopologyType);
    expect(sections.pv).toBe(true);
    expect(sections.battery).toBe(true);
    expect(sections.generator).toBe(true);
  });
});

// ── useHybridForm logic via form-types helpers ────────────────────────────

describe('useHybridForm logic (form-types helpers)', () => {
  it('detectHemisphere returns south for negative latitude', () => {
    expect(detectHemisphere('-33.9')).toBe('south');
  });

  it('detectHemisphere returns north for positive latitude', () => {
    expect(detectHemisphere('51.5')).toBe('north');
  });

  it('detectHemisphere returns north for zero latitude', () => {
    expect(detectHemisphere('0')).toBe('north');
  });

  it('detectHemisphere returns null for non-numeric', () => {
    expect(detectHemisphere('abc')).toBe(null);
  });

  it('isControlModeEnabled returns true only for topology 4', () => {
    expect(isControlModeEnabled(1 as TopologyType)).toBe(false);
    expect(isControlModeEnabled(2 as TopologyType)).toBe(false);
    expect(isControlModeEnabled(3 as TopologyType)).toBe(false);
    expect(isControlModeEnabled(4 as TopologyType)).toBe(true);
    expect(isControlModeEnabled(null)).toBe(false);
  });
});

// ── convertFormToSimulationInput integration ──────────────────────────────

describe('convertFormToSimulationInput for ReviewRunStep', () => {
  function makeForm(overrides: Partial<HybridFormState> = {}): HybridFormState {
    return { ...createDefaultFormState(), topology: 4 as TopologyType, ...overrides };
  }

  it('produces valid SimulationInput from default form with topology 4', () => {
    const input = convertFormToSimulationInput(makeForm(), 42);
    expect(input.system.topology).toBe(4);
    expect(input.seed).toBe(42);
    expect(input.load.summerLoad).toHaveLength(24);
    expect(input.load.winterLoad).toHaveLength(24);
    expect(input.pv).toBeDefined();
    expect(input.battery).toBeDefined();
    expect(input.generator).toBeDefined();
  });

  it('omits PV and battery for topology 1 (Gen-Only)', () => {
    const input = convertFormToSimulationInput(makeForm({ topology: 1 as TopologyType }), 1);
    expect(input.pv).toBeUndefined();
    expect(input.battery).toBeUndefined();
    expect(input.generator).toBeDefined();
  });

  it('omits battery for topology 2 (PV-Gen)', () => {
    const input = convertFormToSimulationInput(makeForm({ topology: 2 as TopologyType }), 1);
    expect(input.pv).toBeDefined();
    expect(input.battery).toBeUndefined();
    expect(input.generator).toBeDefined();
  });

  it('omits generator for topology 3 (PV-Battery)', () => {
    const input = convertFormToSimulationInput(makeForm({ topology: 3 as TopologyType }), 1);
    expect(input.pv).toBeDefined();
    expect(input.battery).toBeDefined();
    expect(input.generator).toBeUndefined();
  });

  it('converts percentage fields to fractions', () => {
    const input = convertFormToSimulationInput(makeForm(), 1);
    // PV efficiency is 95% in form → 0.95 in engine
    expect(input.pv?.effPv).toBeCloseTo(0.95, 4);
    // Battery min charge is 30% → 0.30
    expect(input.battery?.socMin).toBeCloseTo(0.30, 4);
    // Generator min loading is 40% → 0.40
    expect(input.generator?.lMin).toBeCloseTo(0.40, 4);
  });

  it('generates random seed when none provided', () => {
    const input = convertFormToSimulationInput(makeForm());
    expect(typeof input.seed).toBe('number');
    expect(input.seed).toBeGreaterThanOrEqual(0);
  });
});

// ── Default form state sanity ────────────────────────────────────────────

describe('createDefaultFormState for hook initialization', () => {
  it('has null topology by default', () => {
    const state = createDefaultFormState();
    expect(state.topology).toBe(null);
  });

  it('has 24-element load arrays', () => {
    const state = createDefaultFormState();
    expect(state.summerLoads).toHaveLength(24);
    expect(state.winterLoads).toHaveLength(24);
  });

  it('has string-valued load arrays', () => {
    const state = createDefaultFormState();
    for (const v of state.summerLoads) expect(typeof v).toBe('string');
    for (const v of state.winterLoads) expect(typeof v).toBe('string');
  });

  it('has 12 monthly clearness and temp values in PV', () => {
    const state = createDefaultFormState();
    expect(state.pv.monthlyClearness).toHaveLength(12);
    expect(state.pv.monthlyTemps).toHaveLength(12);
  });

  it('returns a new object on each call (no shared references)', () => {
    const a = createDefaultFormState();
    const b = createDefaultFormState();
    expect(a).not.toBe(b);
    expect(a.summerLoads).not.toBe(b.summerLoads);
    expect(a.pv.monthlyClearness).not.toBe(b.pv.monthlyClearness);
  });
});

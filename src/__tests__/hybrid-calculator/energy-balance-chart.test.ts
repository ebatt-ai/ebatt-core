/**
 * Tests for EBATT-103 Sprint 2: EnergyBalanceChart
 * - buildSegments topology-conditional segment generation
 * - Zero-value handling
 * - Segment ordering
 */

import { describe, it, expect } from 'vitest';
import { buildSegments } from '@/components/hybrid/EnergyBalanceChart';
import { TopologyType } from '@/lib/hybrid-calculator/engine/types';
import type { SimulationSummary } from '@/lib/hybrid-calculator/engine/types';

const baseSummary: SimulationSummary = {
  totalEnergyDemand: 87600,
  energyUnsupplied: 438,
  unsuppliedPercent: 0.5,
};

describe('buildSegments', () => {
  it('returns only Unsupplied segment for generator-only with no generator data', () => {
    const segments = buildSegments(baseSummary, TopologyType.GENERATOR_ONLY);
    expect(segments).toHaveLength(1);
    expect(segments[0].label).toBe('Unsupplied');
    expect(segments[0].value).toBe(438);
  });

  it('includes Generator segment when generator data present', () => {
    const summary: SimulationSummary = {
      ...baseSummary,
      generatorOutput: { loadSupplied: 80000, excessGen: 2000, fuelUsed: 15000 },
    };
    const segments = buildSegments(summary, TopologyType.GENERATOR_ONLY);
    const labels = segments.map((s) => s.label);
    expect(labels).toContain('Generator');
    expect(labels).toContain('Unsupplied');
    expect(labels).not.toContain('Useful PV');
    expect(labels).not.toContain('Battery');
  });

  it('includes all segments for PV-Battery-Generator topology', () => {
    const summary: SimulationSummary = {
      ...baseSummary,
      pvOutput: { totalGHI: 1800, totalIncident: 1700, totalPV: 50000, usefulPV: 45000, excessPV: 5000 },
      batterySupplied: 20000,
      generatorOutput: { loadSupplied: 15000, excessGen: 500, fuelUsed: 3000 },
    };
    const segments = buildSegments(summary, TopologyType.PV_BATTERY_GENERATOR);
    const labels = segments.map((s) => s.label);
    expect(labels).toEqual(['Useful PV', 'Battery', 'Generator', 'Unsupplied']);
  });

  it('includes PV and Battery segments for PV-Battery topology', () => {
    const summary: SimulationSummary = {
      ...baseSummary,
      pvOutput: { totalGHI: 1800, totalIncident: 1700, totalPV: 50000, usefulPV: 45000, excessPV: 5000 },
      batterySupplied: 30000,
    };
    const segments = buildSegments(summary, TopologyType.PV_BATTERY);
    const labels = segments.map((s) => s.label);
    expect(labels).toEqual(['Useful PV', 'Battery', 'Unsupplied']);
  });

  it('handles zero unsupplied energy', () => {
    const summary: SimulationSummary = {
      totalEnergyDemand: 87600,
      energyUnsupplied: 0,
      unsuppliedPercent: 0,
      generatorOutput: { loadSupplied: 87600, excessGen: 0, fuelUsed: 20000 },
    };
    const segments = buildSegments(summary, TopologyType.GENERATOR_ONLY);
    const unsupplied = segments.find((s) => s.label === 'Unsupplied');
    expect(unsupplied?.value).toBe(0);
  });

  it('Unsupplied is always the last segment', () => {
    const summary: SimulationSummary = {
      ...baseSummary,
      pvOutput: { totalGHI: 1800, totalIncident: 1700, totalPV: 50000, usefulPV: 45000, excessPV: 5000 },
    };
    const segments = buildSegments(summary, TopologyType.PV_GENERATOR);
    expect(segments[segments.length - 1].label).toBe('Unsupplied');
  });
});

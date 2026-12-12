/**
 * Tests for EBATT-103 Sprint 2: SimulationResultsView
 * - Logic tests for results view integration
 * - Verifies correct prop threading to SummaryCards/EnergyBalanceChart
 * - Topology name mapping
 */

import { describe, it, expect } from 'vitest';
import { TopologyType } from '@/lib/hybrid-calculator/engine/types';
import { buildCards } from '@/components/hybrid/SummaryCards';
import { buildSegments } from '@/components/hybrid/EnergyBalanceChart';
import type { SimulationSummary } from '@/lib/hybrid-calculator/engine/types';

// Full summary with all fields populated
const fullSummary: SimulationSummary = {
  totalEnergyDemand: 100000,
  energyUnsupplied: 500,
  unsuppliedPercent: 0.5,
  pvOutput: { totalGHI: 1800, totalIncident: 1700, totalPV: 60000, usefulPV: 55000, excessPV: 5000 },
  batterySupplied: 25000,
  generatorOutput: { loadSupplied: 20000, excessGen: 1000, fuelUsed: 5000 },
};

describe('SimulationResultsView integration', () => {
  it('SummaryCards and EnergyBalanceChart produce correct data for PV-Battery-Generator', () => {
    const cards = buildCards(fullSummary, TopologyType.PV_BATTERY_GENERATOR);
    const segments = buildSegments(fullSummary, TopologyType.PV_BATTERY_GENERATOR);

    // Cards should include all categories
    const cardLabels = cards.map((c) => c.label);
    expect(cardLabels).toContain('Total Demand');
    expect(cardLabels).toContain('PV Generated');
    expect(cardLabels).toContain('Battery Supplied');
    expect(cardLabels).toContain('Generator Output');
    expect(cardLabels).toContain('Fuel Used');

    // Segments should have all 4 energy sources
    expect(segments).toHaveLength(4);
    const segLabels = segments.map((s) => s.label);
    expect(segLabels).toEqual(['Useful PV', 'Battery', 'Generator', 'Unsupplied']);
  });

  it('energy balance segments sum to supplied + unsupplied', () => {
    const segments = buildSegments(fullSummary, TopologyType.PV_BATTERY_GENERATOR);
    const segmentTotal = segments.reduce((acc, s) => acc + s.value, 0);
    // usefulPV(55000) + battery(25000) + generator(20000) + unsupplied(500) = 100500
    expect(segmentTotal).toBe(55000 + 25000 + 20000 + 500);
  });

  it('cards count matches expected for each topology', () => {
    // Gen-Only with data: 3 base + 3 generator = 6
    const genSummary: SimulationSummary = {
      ...fullSummary,
      pvOutput: undefined,
      batterySupplied: undefined,
    };
    expect(buildCards(genSummary, TopologyType.GENERATOR_ONLY)).toHaveLength(6);

    // PV-Battery with data: 3 base + 3 PV + 1 battery = 7
    const pvBattSummary: SimulationSummary = {
      ...fullSummary,
      generatorOutput: undefined,
    };
    expect(buildCards(pvBattSummary, TopologyType.PV_BATTERY)).toHaveLength(7);

    // Full PV-Battery-Generator: 3 base + 3 PV + 1 battery + 3 generator = 10
    expect(buildCards(fullSummary, TopologyType.PV_BATTERY_GENERATOR)).toHaveLength(10);
  });

  it('handles minimal summary with no optional fields gracefully', () => {
    const minimal: SimulationSummary = {
      totalEnergyDemand: 50000,
      energyUnsupplied: 50000,
      unsuppliedPercent: 100,
    };
    const cards = buildCards(minimal, TopologyType.GENERATOR_ONLY);
    expect(cards).toHaveLength(3); // only base cards — no generator data provided
    const segments = buildSegments(minimal, TopologyType.GENERATOR_ONLY);
    expect(segments).toHaveLength(1); // only Unsupplied
    expect(segments[0].value).toBe(50000);
  });
});

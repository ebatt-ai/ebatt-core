/**
 * Tests for EBATT-103 Sprint 2: SummaryCards
 * - buildCards topology-conditional card generation
 * - formatKWh/formatLitres formatting
 * - unsuppliedColor thresholds
 * - hasPV/hasBattery/hasGenerator topology checks
 */

import { describe, it, expect } from 'vitest';
import {
  buildCards,
  formatKWh,
  formatLitres,
  unsuppliedColor,
  hasPV,
  hasBattery,
  hasGenerator,
} from '@/components/hybrid/SummaryCards';
import { TopologyType } from '@/lib/hybrid-calculator/engine/types';
import type { SimulationSummary } from '@/lib/hybrid-calculator/engine/types';

// ── Topology helpers ──────────────────────────────────────────────────────

describe('topology helpers', () => {
  it('hasPV returns true for topologies 2, 3, 4', () => {
    expect(hasPV(TopologyType.GENERATOR_ONLY)).toBe(false);
    expect(hasPV(TopologyType.PV_GENERATOR)).toBe(true);
    expect(hasPV(TopologyType.PV_BATTERY)).toBe(true);
    expect(hasPV(TopologyType.PV_BATTERY_GENERATOR)).toBe(true);
  });

  it('hasBattery returns true for topologies 3, 4', () => {
    expect(hasBattery(TopologyType.GENERATOR_ONLY)).toBe(false);
    expect(hasBattery(TopologyType.PV_GENERATOR)).toBe(false);
    expect(hasBattery(TopologyType.PV_BATTERY)).toBe(true);
    expect(hasBattery(TopologyType.PV_BATTERY_GENERATOR)).toBe(true);
  });

  it('hasGenerator returns true for topologies 1, 2, 4', () => {
    expect(hasGenerator(TopologyType.GENERATOR_ONLY)).toBe(true);
    expect(hasGenerator(TopologyType.PV_GENERATOR)).toBe(true);
    expect(hasGenerator(TopologyType.PV_BATTERY)).toBe(false);
    expect(hasGenerator(TopologyType.PV_BATTERY_GENERATOR)).toBe(true);
  });
});

// ── Formatting ────────────────────────────────────────────────────────────

describe('formatKWh', () => {
  it('formats values under 1000 with 1 decimal', () => {
    expect(formatKWh(42.567)).toBe('42.6');
    expect(formatKWh(0)).toBe('0.0');
    expect(formatKWh(999.9)).toBe('999.9');
  });

  it('formats thousands as k', () => {
    expect(formatKWh(1000)).toBe('1.0k');
    expect(formatKWh(1500)).toBe('1.5k');
    expect(formatKWh(999999)).toBe('1000.0k');
  });

  it('formats millions as M', () => {
    expect(formatKWh(1_000_000)).toBe('1.0M');
    expect(formatKWh(2_500_000)).toBe('2.5M');
  });
});

describe('formatLitres', () => {
  it('formats values under 1000 as integers', () => {
    expect(formatLitres(42.7)).toBe('43');
    expect(formatLitres(0)).toBe('0');
  });

  it('formats thousands as k', () => {
    expect(formatLitres(1000)).toBe('1.0k');
    expect(formatLitres(2500)).toBe('2.5k');
  });
});

// ── Unsupplied color thresholds ───────────────────────────────────────────

describe('unsuppliedColor', () => {
  it('returns green for <1%', () => {
    expect(unsuppliedColor(0)).toBe('green');
    expect(unsuppliedColor(0.5)).toBe('green');
    expect(unsuppliedColor(0.99)).toBe('green');
  });

  it('returns amber for 1-5%', () => {
    expect(unsuppliedColor(1)).toBe('amber');
    expect(unsuppliedColor(3)).toBe('amber');
    expect(unsuppliedColor(5)).toBe('amber');
  });

  it('returns red for >5%', () => {
    expect(unsuppliedColor(5.1)).toBe('red');
    expect(unsuppliedColor(50)).toBe('red');
  });
});

// ── buildCards ─────────────────────────────────────────────────────────────

const baseSummary: SimulationSummary = {
  totalEnergyDemand: 87600,
  energyUnsupplied: 438,
  unsuppliedPercent: 0.5,
};

describe('buildCards', () => {
  it('returns 3 base cards for generator-only topology (no optional data)', () => {
    const cards = buildCards(baseSummary, TopologyType.GENERATOR_ONLY);
    const labels = cards.map((c) => c.label);
    expect(labels).toContain('Total Demand');
    expect(labels).toContain('Unsupplied Energy');
    expect(labels).toContain('Unsupplied');
    // No PV or battery cards
    expect(labels).not.toContain('PV Generated');
    expect(labels).not.toContain('Battery Supplied');
  });

  it('includes generator cards when generator topology and data present', () => {
    const summary: SimulationSummary = {
      ...baseSummary,
      generatorOutput: { loadSupplied: 80000, excessGen: 2000, fuelUsed: 15000 },
    };
    const cards = buildCards(summary, TopologyType.GENERATOR_ONLY);
    const labels = cards.map((c) => c.label);
    expect(labels).toContain('Generator Output');
    expect(labels).toContain('Fuel Used');
    expect(labels).toContain('Excess Generator');
  });

  it('includes PV cards for PV-Generator topology', () => {
    const summary: SimulationSummary = {
      ...baseSummary,
      pvOutput: { totalGHI: 1800, totalIncident: 1700, totalPV: 50000, usefulPV: 45000, excessPV: 5000 },
      generatorOutput: { loadSupplied: 40000, excessGen: 1000, fuelUsed: 8000 },
    };
    const cards = buildCards(summary, TopologyType.PV_GENERATOR);
    const labels = cards.map((c) => c.label);
    expect(labels).toContain('PV Generated');
    expect(labels).toContain('Useful PV');
    expect(labels).toContain('Excess PV');
    expect(labels).toContain('Generator Output');
  });

  it('includes battery card for PV-Battery topology', () => {
    const summary: SimulationSummary = {
      ...baseSummary,
      pvOutput: { totalGHI: 1800, totalIncident: 1700, totalPV: 50000, usefulPV: 45000, excessPV: 5000 },
      batterySupplied: 30000,
    };
    const cards = buildCards(summary, TopologyType.PV_BATTERY);
    const labels = cards.map((c) => c.label);
    expect(labels).toContain('Battery Supplied');
    expect(labels).not.toContain('Generator Output');
  });

  it('includes all sections for PV-Battery-Generator topology', () => {
    const summary: SimulationSummary = {
      ...baseSummary,
      pvOutput: { totalGHI: 1800, totalIncident: 1700, totalPV: 50000, usefulPV: 45000, excessPV: 5000 },
      batterySupplied: 20000,
      generatorOutput: { loadSupplied: 15000, excessGen: 500, fuelUsed: 3000 },
    };
    const cards = buildCards(summary, TopologyType.PV_BATTERY_GENERATOR);
    const labels = cards.map((c) => c.label);
    expect(labels).toContain('PV Generated');
    expect(labels).toContain('Battery Supplied');
    expect(labels).toContain('Generator Output');
    expect(labels).toContain('Fuel Used');
  });

  it('omits PV cards when pvOutput is undefined even for PV topology', () => {
    const cards = buildCards(baseSummary, TopologyType.PV_BATTERY);
    const labels = cards.map((c) => c.label);
    expect(labels).not.toContain('PV Generated');
  });

  it('formats kWh values correctly in cards', () => {
    const summary: SimulationSummary = {
      totalEnergyDemand: 2500000,
      energyUnsupplied: 125,
      unsuppliedPercent: 0.005,
    };
    const cards = buildCards(summary, TopologyType.GENERATOR_ONLY);
    const demandCard = cards.find((c) => c.label === 'Total Demand');
    expect(demandCard?.value).toBe('2.5M');
    const unsuppliedCard = cards.find((c) => c.label === 'Unsupplied Energy');
    expect(unsuppliedCard?.value).toBe('125.0');
  });

  it('assigns correct color for unsupplied cards', () => {
    const highUnsupplied: SimulationSummary = {
      totalEnergyDemand: 100000,
      energyUnsupplied: 10000,
      unsuppliedPercent: 10,
    };
    const cards = buildCards(highUnsupplied, TopologyType.GENERATOR_ONLY);
    const pctCard = cards.find((c) => c.label === 'Unsupplied');
    expect(pctCard?.color).toBe('red');
  });
});

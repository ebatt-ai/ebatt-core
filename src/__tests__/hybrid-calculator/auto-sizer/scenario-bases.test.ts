/**
 * Scenario Bases — Unit Tests (EBATT-944 Sprint 1)
 *
 * Pins the one shared basis the auto-sizer and (from Sprint 3) the CYC-1 route
 * read: preset scaling, budget fractions, PSH, region, design temperature and
 * the exact legacy unknown-preset message.
 */

import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  buildScenarioBases,
  SCENARIO_ORDER,
} from '@/lib/hybrid-calculator/auto-sizer/scenario-bases';
import { estimateMonthlyTemp } from '@/lib/hybrid-calculator/auto-sizer/simulation-input';
import { selectVoltage } from '@/lib/hybrid-calculator/auto-sizer/sizing-rules';
import type { QuickDesignInput } from '@/lib/hybrid-calculator/auto-sizer/types';

const LOCATION = { latitude: -1.29, longitude: 36.82, country: 'KE' };

function makeInput(overrides: Partial<QuickDesignInput> = {}): QuickDesignInput {
  return {
    applicationId: 'telecom',
    size: 'medium',
    location: LOCATION,
    autonomyHours: 12,
    budgetPreference: 'balanced',
    ...overrides,
  };
}

describe('buildScenarioBases', () => {
  it('should scale a 24-step preset and expose the daily energy and peak', () => {
    const { bases, peakSunHours, regionId } = buildScenarioBases(makeInput());
    const balanced = bases[1];

    expect(balanced.scaledSummerLoads).toHaveLength(24);
    expect(balanced.scaledWinterLoads).toHaveLength(24);
    expect(balanced.dailyLoadKWh).toBeCloseTo(984.7, 9);
    expect(balanced.peakLoadKW).toBeCloseTo(59.3, 9);
    expect(selectVoltage(balanced.peakLoadKW)).toBe(48);
    expect(peakSunHours).toBeGreaterThan(0);
    expect(regionId).toBe('sub-saharan-africa');
  });

  it('should carry the budget fractions and labels in scenario order', () => {
    const { bases } = buildScenarioBases(makeInput());

    expect(SCENARIO_ORDER).toEqual(['economy', 'balanced', 'premium']);
    expect(bases.map((b) => b.budgetPreference)).toEqual(['economy', 'balanced', 'premium']);
    expect(bases.map((b) => b.label)).toEqual(['Economy', 'Balanced', 'Premium']);
    expect(bases.map((b) => b.autonomyFraction)).toEqual([0.8, 1.0, 1.2]);
    for (const basis of bases) {
      expect(basis.autonomyHours).toBe(12);
    }
  });

  it('should take the design temperature from provided solar data', () => {
    const { bases } = buildScenarioBases(makeInput({
      solarData: {
        monthlyKtm: Array(12).fill(0.55),
        ambientTemp: Array(12).fill(28),
      },
    }));

    for (const basis of bases) {
      expect(basis.designTemperatureC).toBe(28);
    }
  });

  it('should fall back to the coldest estimated monthly temperature', () => {
    const { bases } = buildScenarioBases(makeInput());
    const expected = Math.min(...estimateMonthlyTemp(LOCATION.latitude));

    for (const basis of bases) {
      expect(basis.designTemperatureC).toBe(expected);
    }
  });

  it('should throw the exact legacy message for an unknown preset', () => {
    expect(() => buildScenarioBases(makeInput({ applicationId: 'nonexistent' }))).toThrow(
      'Unknown application preset: "nonexistent". Valid IDs: telecom, residential, commercial, industrial, mining-camp, island-resort, rural-clinic, edge-data-centre, agricultural, rural-community',
    );
  });

  it('should keep sizing-rules.ts at or below the 300-line cap', () => {
    const source = readFileSync('src/lib/hybrid-calculator/auto-sizer/sizing-rules.ts', 'utf8');
    expect(source.trimEnd().split('\n').length).toBeLessThanOrEqual(300);
  });
});

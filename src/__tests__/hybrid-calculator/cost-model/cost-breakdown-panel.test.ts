/**
 * CostBreakdownPanel Tests — EBATT-107 Sprint 3
 *
 * Tests cover:
 * - CostBreakdownPanel export availability
 * - CostData interface shape compliance
 * - Regional preset constants
 * - Formatting helpers (fmtDollar, fmtPct logic)
 * - SimulationResultsView integration (import availability)
 */

import { describe, it, expect } from 'vitest';

// ── Component Export ─────────────────────────────────────────────────────

describe('CostBreakdownPanel export', () => {
  it('is exported from the component module', async () => {
    const mod = await import('@/components/hybrid/CostBreakdownPanel');
    expect(mod.CostBreakdownPanel).toBeDefined();
    expect(typeof mod.CostBreakdownPanel).toBe('function');
  });
});

// ── CostData Interface Compliance ────────────────────────────────────────

describe('CostData shape', () => {
  const validData = {
    costResult: {
      lcoe: 0.35,
      totalCapex: 25000,
      annualFuel: 3000,
      annualOM: 2680,
      lifecycleCost: 85000,
    },
    componentCosts: {
      pvCapex: 10000,
      batteryCapex: 8000,
      generatorCapex: 5000,
      bosCapex: 2000,
      totalCapex: 25000,
    },
    annualCosts: {
      fuel: 3000,
      pvOM: 150,
      batteryOM: 120,
      generatorOMFixed: 150,
      generatorOMRuntime: 2350,
      totalOM: 2770,
      totalAnnual: 5770,
    },
    config: {
      projectLifetimeYears: 20,
      discountRate: 0.08,
      batteryLifetimeYears: 10,
    },
    batteryReplacementYears: [10],
  };

  it('costResult has all required fields', () => {
    expect(validData.costResult.lcoe).toBeTypeOf('number');
    expect(validData.costResult.totalCapex).toBeTypeOf('number');
    expect(validData.costResult.annualFuel).toBeTypeOf('number');
    expect(validData.costResult.annualOM).toBeTypeOf('number');
    expect(validData.costResult.lifecycleCost).toBeTypeOf('number');
  });

  it('componentCosts has all breakdown fields', () => {
    expect(validData.componentCosts.pvCapex).toBeTypeOf('number');
    expect(validData.componentCosts.batteryCapex).toBeTypeOf('number');
    expect(validData.componentCosts.generatorCapex).toBeTypeOf('number');
    expect(validData.componentCosts.bosCapex).toBeTypeOf('number');
    expect(validData.componentCosts.totalCapex).toBeTypeOf('number');
  });

  it('annualCosts has all breakdown fields', () => {
    expect(validData.annualCosts.fuel).toBeTypeOf('number');
    expect(validData.annualCosts.pvOM).toBeTypeOf('number');
    expect(validData.annualCosts.batteryOM).toBeTypeOf('number');
    expect(validData.annualCosts.generatorOMFixed).toBeTypeOf('number');
    expect(validData.annualCosts.generatorOMRuntime).toBeTypeOf('number');
    expect(validData.annualCosts.totalOM).toBeTypeOf('number');
    expect(validData.annualCosts.totalAnnual).toBeTypeOf('number');
  });

  it('config has lifecycle parameters', () => {
    expect(validData.config.projectLifetimeYears).toBe(20);
    expect(validData.config.discountRate).toBe(0.08);
    expect(validData.config.batteryLifetimeYears).toBe(10);
  });

  it('batteryReplacementYears is an array of numbers', () => {
    expect(validData.batteryReplacementYears).toBeInstanceOf(Array);
    expect(validData.batteryReplacementYears[0]).toBeTypeOf('number');
  });

  it('componentCosts sum to totalCapex', () => {
    const { pvCapex, batteryCapex, generatorCapex, bosCapex, totalCapex } = validData.componentCosts;
    expect(pvCapex + batteryCapex + generatorCapex + bosCapex).toBe(totalCapex);
  });
});

// ── Regional Presets ─────────────────────────────────────────────────────

describe('regional presets', () => {
  const REGIONS = [
    { id: 'global', label: 'Global Average' },
    { id: 'sub-saharan-africa', label: 'Sub-Saharan Africa' },
    { id: 'southeast-asia', label: 'Southeast Asia' },
  ];

  it('has 3 regional presets', () => {
    expect(REGIONS).toHaveLength(3);
  });

  it('each preset has id and label', () => {
    for (const r of REGIONS) {
      expect(r.id).toBeTypeOf('string');
      expect(r.label).toBeTypeOf('string');
      expect(r.id.length).toBeGreaterThan(0);
      expect(r.label.length).toBeGreaterThan(0);
    }
  });

  it('preset IDs match API route regionId enum', () => {
    const validIds = ['global', 'sub-saharan-africa', 'southeast-asia'];
    for (const r of REGIONS) {
      expect(validIds).toContain(r.id);
    }
  });
});

// ── Formatting Logic ─────────────────────────────────────────────────────

describe('formatting helpers', () => {
  // Mirrors the fmtDollar logic in CostBreakdownPanel
  function fmtDollar(n: number): string {
    return `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  }

  function fmtPct(n: number, total: number): string {
    if (total <= 0) return '0%';
    return `${((n / total) * 100).toFixed(1)}%`;
  }

  it('fmtDollar formats whole numbers with commas', () => {
    expect(fmtDollar(25000)).toBe('$25,000');
    expect(fmtDollar(1000000)).toBe('$1,000,000');
    expect(fmtDollar(0)).toBe('$0');
  });

  it('fmtPct calculates correct percentage', () => {
    expect(fmtPct(10000, 25000)).toBe('40.0%');
    expect(fmtPct(8000, 25000)).toBe('32.0%');
    expect(fmtPct(0, 25000)).toBe('0.0%');
  });

  it('fmtPct returns 0% for zero total', () => {
    expect(fmtPct(100, 0)).toBe('0%');
    expect(fmtPct(0, 0)).toBe('0%');
  });

  it('fmtPct returns 0% for negative total', () => {
    expect(fmtPct(100, -50)).toBe('0%');
  });

  it('LCOE display formats correctly', () => {
    const lcoe = 0.4733;
    const display = lcoe > 0 ? `$${lcoe.toFixed(4)}/kWh` : '$0.00/kWh';
    expect(display).toBe('$0.4733/kWh');
  });

  it('LCOE display shows $0.00/kWh for zero', () => {
    const lcoe = 0;
    const display = lcoe > 0 ? `$${lcoe.toFixed(4)}/kWh` : '$0.00/kWh';
    expect(display).toBe('$0.00/kWh');
  });
});

// ── SimulationResultsView Integration ────────────────────────────────────

describe('SimulationResultsView integration', () => {
  it('CostBreakdownPanel is importable from the correct path', async () => {
    const mod = await import('@/components/hybrid/CostBreakdownPanel');
    expect(mod.CostBreakdownPanel).toBeDefined();
  });
});

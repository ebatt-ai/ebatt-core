import { describe, it, expect } from 'vitest';
import { getRequiredSections } from '@/lib/hybrid-calculator/form-types';
import {
  DEFAULT_PV,
  DEFAULT_BATTERY,
  DEFAULT_GENERATOR,
  DEFAULT_MONTHLY_CLEARNESS,
  DEFAULT_MONTHLY_TEMPS,
  DEFAULT_DISCHARGE_HOURS,
  DEFAULT_DISCHARGE_CURRENTS,
} from '@/lib/hybrid-calculator/form-defaults';
import { MIN_DISCHARGE_ROWS, MAX_DISCHARGE_ROWS } from '@/components/hybrid/BatteryInputPanel';
import type { TopologyType } from '@/lib/hybrid-calculator/engine/types';

describe('getRequiredSections', () => {
  it('returns all false for null topology', () => {
    expect(getRequiredSections(null)).toEqual({ pv: false, battery: false, generator: false });
  });

  it('returns generator only for topology 1 (Gen-Only)', () => {
    expect(getRequiredSections(1 as TopologyType)).toEqual({ pv: false, battery: false, generator: true });
  });

  it('returns pv + generator for topology 2 (PV-Gen)', () => {
    expect(getRequiredSections(2 as TopologyType)).toEqual({ pv: true, battery: false, generator: true });
  });

  it('returns pv + battery for topology 3 (PV-Battery)', () => {
    expect(getRequiredSections(3 as TopologyType)).toEqual({ pv: true, battery: true, generator: false });
  });

  it('returns all true for topology 4 (PV-Battery-Gen)', () => {
    expect(getRequiredSections(4 as TopologyType)).toEqual({ pv: true, battery: true, generator: true });
  });
});

describe('PV defaults', () => {
  it('has exactly 12 monthly clearness values', () => {
    expect(DEFAULT_PV.monthlyClearness).toHaveLength(12);
    expect(DEFAULT_MONTHLY_CLEARNESS).toHaveLength(12);
  });

  it('has all monthly clearness values in [0, 1]', () => {
    for (const v of DEFAULT_MONTHLY_CLEARNESS) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('has exactly 12 monthly temperature values', () => {
    expect(DEFAULT_PV.monthlyTemps).toHaveLength(12);
    expect(DEFAULT_MONTHLY_TEMPS).toHaveLength(12);
  });

  it('has all monthly temperatures as finite numbers', () => {
    for (const v of DEFAULT_MONTHLY_TEMPS) {
      expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('has percentage fields in 0-100 range', () => {
    const pctFields = ['environmentalDerating', 'manufacturerToleranceDerating', 'efficiency', 'albedo'] as const;
    for (const field of pctFields) {
      const val = parseFloat(DEFAULT_PV[field]);
      expect(val).toBeGreaterThanOrEqual(0);
      expect(val).toBeLessThanOrEqual(100);
    }
  });
});

describe('Battery defaults', () => {
  it('has exactly 5 discharge hours, all positive', () => {
    expect(DEFAULT_DISCHARGE_HOURS).toHaveLength(5);
    for (const v of DEFAULT_DISCHARGE_HOURS) {
      expect(v).toBeGreaterThan(0);
    }
  });

  it('has exactly 5 discharge currents, all positive', () => {
    expect(DEFAULT_DISCHARGE_CURRENTS).toHaveLength(5);
    for (const v of DEFAULT_DISCHARGE_CURRENTS) {
      expect(v).toBeGreaterThan(0);
    }
  });

  it('has string arrays matching raw number arrays', () => {
    expect(DEFAULT_BATTERY.dischargeHours).toHaveLength(5);
    expect(DEFAULT_BATTERY.dischargeCurrents).toHaveLength(5);
  });

  it('has percentage fields in 0-100 range', () => {
    const pctFields = ['efficiency', 'initialCharge', 'minCharge', 'chargeSetpoint'] as const;
    for (const field of pctFields) {
      const val = parseFloat(DEFAULT_BATTERY[field]);
      expect(val).toBeGreaterThanOrEqual(0);
      expect(val).toBeLessThanOrEqual(100);
    }
  });
});

describe('Generator defaults', () => {
  it('has all 5 required fields as non-empty strings', () => {
    const fields = ['numGenerators', 'nominalCapacity', 'minLoading', 'fuelEfficiency', 'chargerEfficiency'] as const;
    for (const field of fields) {
      expect(DEFAULT_GENERATOR[field]).toBeTruthy();
      expect(DEFAULT_GENERATOR[field].length).toBeGreaterThan(0);
    }
  });

  it('has percentage fields in 0-100 range', () => {
    const pctFields = ['minLoading', 'chargerEfficiency'] as const;
    for (const field of pctFields) {
      const val = parseFloat(DEFAULT_GENERATOR[field]);
      expect(val).toBeGreaterThanOrEqual(0);
      expect(val).toBeLessThanOrEqual(100);
    }
  });
});

describe('Discharge table bounds', () => {
  it('defines minimum rows as 2', () => {
    expect(MIN_DISCHARGE_ROWS).toBe(2);
  });

  it('defines maximum rows as 10', () => {
    expect(MAX_DISCHARGE_ROWS).toBe(10);
  });

  it('default discharge data has rows between min and max', () => {
    const count = DEFAULT_BATTERY.dischargeHours.length;
    expect(count).toBeGreaterThanOrEqual(MIN_DISCHARGE_ROWS);
    expect(count).toBeLessThanOrEqual(MAX_DISCHARGE_ROWS);
  });
});

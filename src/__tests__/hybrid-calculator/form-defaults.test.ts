import { describe, it, expect } from 'vitest';
import {
  DEFAULT_SUMMER_LOADS,
  DEFAULT_WINTER_LOADS,
  DEFAULT_MONTHLY_CLEARNESS,
  DEFAULT_MONTHLY_TEMPS,
  DEFAULT_DISCHARGE_HOURS,
  DEFAULT_DISCHARGE_CURRENTS,
  DEFAULT_PV,
  DEFAULT_BATTERY,
  DEFAULT_GENERATOR,
  createDefaultFormState,
} from '@/lib/hybrid-calculator/form-defaults';

describe('form-defaults', () => {
  describe('load profile arrays', () => {
    it('should have 24 summer load values', () => {
      expect(DEFAULT_SUMMER_LOADS).toHaveLength(24);
    });

    it('should have 24 winter load values', () => {
      expect(DEFAULT_WINTER_LOADS).toHaveLength(24);
    });

    it('should have all positive load values', () => {
      for (const v of DEFAULT_SUMMER_LOADS) expect(v).toBeGreaterThan(0);
      for (const v of DEFAULT_WINTER_LOADS) expect(v).toBeGreaterThan(0);
    });

    it('should match Django HLFS_INIT summer hour 0 = 43.9', () => {
      expect(DEFAULT_SUMMER_LOADS[0]).toBe(43.9);
    });

    it('should match Django HLFS_INIT winter hour 6 = 43.2', () => {
      expect(DEFAULT_WINTER_LOADS[6]).toBe(43.2);
    });
  });

  describe('monthly solar arrays', () => {
    it('should have 12 clearness index values', () => {
      expect(DEFAULT_MONTHLY_CLEARNESS).toHaveLength(12);
    });

    it('should have 12 temperature values', () => {
      expect(DEFAULT_MONTHLY_TEMPS).toHaveLength(12);
    });

    it('should match Django MSFS_INIT clearness month 1 = 0.448', () => {
      expect(DEFAULT_MONTHLY_CLEARNESS[0]).toBe(0.448);
    });

    it('should match Django MSFS_INIT temp month 1 = 25.59', () => {
      expect(DEFAULT_MONTHLY_TEMPS[0]).toBe(25.59);
    });

    it('should have clearness values between 0 and 1', () => {
      for (const v of DEFAULT_MONTHLY_CLEARNESS) {
        expect(v).toBeGreaterThan(0);
        expect(v).toBeLessThan(1);
      }
    });
  });

  describe('battery discharge arrays', () => {
    it('should have 5 discharge points', () => {
      expect(DEFAULT_DISCHARGE_HOURS).toHaveLength(5);
      expect(DEFAULT_DISCHARGE_CURRENTS).toHaveLength(5);
    });

    it('should match Django BCFS_INIT first point [1h, 600A]', () => {
      expect(DEFAULT_DISCHARGE_HOURS[0]).toBe(1);
      expect(DEFAULT_DISCHARGE_CURRENTS[0]).toBe(600);
    });

    it('should match Django BCFS_INIT last point [10h, 100.2A]', () => {
      expect(DEFAULT_DISCHARGE_HOURS[4]).toBe(10);
      expect(DEFAULT_DISCHARGE_CURRENTS[4]).toBe(100.2);
    });
  });

  describe('component defaults', () => {
    it('should have PV defaults matching Django models.py', () => {
      expect(DEFAULT_PV.dcOutput).toBe('175000');
      expect(DEFAULT_PV.coupling).toBe('DC');
      expect(DEFAULT_PV.tilt).toBe('10');
      expect(DEFAULT_PV.azimuth).toBe('180');
      expect(DEFAULT_PV.albedo).toBe('20');
    });

    it('should have battery defaults matching Django models.py', () => {
      expect(DEFAULT_BATTERY.numBatteries).toBe('2');
      expect(DEFAULT_BATTERY.nominalCapacity).toBe('1000');
      // BUG-FIX-65: default nominal DC voltage lowered 400→48 to match the
      // initial telecom preset (lethal-default removal). Other presets set
      // their own voltage via handlePresetChange.
      expect(DEFAULT_BATTERY.nominalVoltage).toBe('48');
      expect(DEFAULT_BATTERY.efficiency).toBe('94');
    });

    it('should have generator defaults matching Django models.py', () => {
      expect(DEFAULT_GENERATOR.numGenerators).toBe('1');
      expect(DEFAULT_GENERATOR.nominalCapacity).toBe('60');
      expect(DEFAULT_GENERATOR.fuelEfficiency).toBe('0.27');
    });
  });

  describe('createDefaultFormState', () => {
    it('should return form state with null topology', () => {
      const state = createDefaultFormState();
      expect(state.topology).toBeNull();
    });

    it('should return form state with 24-element load arrays as strings', () => {
      const state = createDefaultFormState();
      expect(state.summerLoads).toHaveLength(24);
      expect(state.winterLoads).toHaveLength(24);
      expect(state.summerLoads[0]).toBe('43.9');
    });

    it('should return independent copies (no shared references)', () => {
      const a = createDefaultFormState();
      const b = createDefaultFormState();
      a.summerLoads[0] = '999';
      expect(b.summerLoads[0]).toBe('43.9');
    });
  });
});

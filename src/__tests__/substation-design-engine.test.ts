/**
 * Tests for substation design engine (EBATT-012 Sprint 1).
 * Covers: standard load profiles, IEEE 485 input transformation,
 * override merging, end-to-end design results.
 */
import { describe, it, expect, vi } from 'vitest';

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock('server-only', () => ({}));
import {
  getStandardLoadProfile,
  buildIEEE485LoadSteps,
  designSubstationBattery,
} from '@/lib/substation/design-engine';
import {
  STANDARD_LOAD_PROFILES,
  VOLTAGE_CLASSES,
} from '@/lib/substation/constants';
import type { SubstationConfig, VoltageClass } from '@/lib/substation/types';

describe('getStandardLoadProfile', () => {
  it('should return a profile for each voltage class', () => {
    for (const vc of VOLTAGE_CLASSES) {
      const profile = getStandardLoadProfile(vc);
      expect(profile.voltageClass).toBe(vc);
      expect(profile.dcSystemVoltage).toBeGreaterThan(0);
      expect(profile.continuous.totalContinuousA).toBeGreaterThan(0);
    }
  });

  it('should return a deep copy (mutations do not affect template)', () => {
    const profile = getStandardLoadProfile('132kV');
    profile.continuous.protectionRelays = 999;
    const fresh = getStandardLoadProfile('132kV');
    expect(fresh.continuous.protectionRelays).toBe(STANDARD_LOAD_PROFILES['132kV'].continuous.protectionRelays);
  });

  it('should map 11kV to 48V DC', () => {
    expect(getStandardLoadProfile('11kV').dcSystemVoltage).toBe(48);
  });

  it('should map 33kV/66kV/132kV to 125V DC', () => {
    expect(getStandardLoadProfile('33kV').dcSystemVoltage).toBe(125);
    expect(getStandardLoadProfile('66kV').dcSystemVoltage).toBe(125);
    expect(getStandardLoadProfile('132kV').dcSystemVoltage).toBe(125);
  });

  it('should map 220kV/500kV to 250V DC', () => {
    expect(getStandardLoadProfile('220kV').dcSystemVoltage).toBe(250);
    expect(getStandardLoadProfile('500kV').dcSystemVoltage).toBe(250);
  });

  it('should have totalContinuousA equal to sum of individual continuous loads', () => {
    for (const vc of VOLTAGE_CLASSES) {
      const c = getStandardLoadProfile(vc).continuous;
      const sum = c.protectionRelays + c.controlCircuits + c.scadaRtu + c.emergencyLighting + c.alarms;
      expect(c.totalContinuousA).toBeCloseTo(sum, 1);
    }
  });
});

describe('buildIEEE485LoadSteps', () => {
  const baseConfig: SubstationConfig = {
    voltageClass: '132kV',
    dcSystemVoltage: 125,
    breakerCount: 20,
    environment: 'indoor',
    temperatureCelsius: 25,
    backupTimeHours: 8,
    agingFactor: 1.25,
    designMargin: 1.10,
  };

  it('should produce at least 2 load steps (continuous + trip)', () => {
    const profile = getStandardLoadProfile('132kV');
    const loads = buildIEEE485LoadSteps(profile, baseConfig);
    expect(loads.length).toBeGreaterThanOrEqual(2);
  });

  it('should have continuous load spanning full backup duration', () => {
    const profile = getStandardLoadProfile('132kV');
    const loads = buildIEEE485LoadSteps(profile, baseConfig);
    const continuousLoad = loads.find(l => l.description.includes('Continuous'));
    expect(continuousLoad).toBeDefined();
    expect(continuousLoad!.startTime).toBe(0);
    expect(continuousLoad!.endTime).toBe(480); // 8h * 60min
    expect(continuousLoad!.current).toBe(12.0); // 132kV continuous load
  });

  it('should have trip coil load at t=0', () => {
    const profile = getStandardLoadProfile('132kV');
    const loads = buildIEEE485LoadSteps(profile, baseConfig);
    const tripLoad = loads.find(l => l.description.includes('trip'));
    expect(tripLoad).toBeDefined();
    expect(tripLoad!.startTime).toBe(0);
    expect(tripLoad!.current).toBe(200); // 20 breakers * 10A
  });

  it('should have close coil load near end of backup', () => {
    const profile = getStandardLoadProfile('132kV');
    const loads = buildIEEE485LoadSteps(profile, baseConfig);
    const closeLoad = loads.find(l => l.description.includes('close'));
    expect(closeLoad).toBeDefined();
    expect(closeLoad!.endTime).toBe(480);
    expect(closeLoad!.current).toBe(1000); // 20 breakers * 50A
  });

  it('should include motor operator load for voltage classes with motor operators', () => {
    const profile = getStandardLoadProfile('132kV');
    const loads = buildIEEE485LoadSteps(profile, baseConfig);
    const motorLoad = loads.find(l => l.description.includes('Motor'));
    expect(motorLoad).toBeDefined();
    expect(motorLoad!.current).toBe(200); // 20 breakers * 10A motor
  });

  it('should not include motor operator load for 11kV (motorOperatorA=0)', () => {
    const profile = getStandardLoadProfile('11kV');
    const config11kv: SubstationConfig = { ...baseConfig, voltageClass: '11kV', dcSystemVoltage: 48 };
    const loads = buildIEEE485LoadSteps(profile, config11kv);
    const motorLoad = loads.find(l => l.description.includes('Motor'));
    expect(motorLoad).toBeUndefined();
  });

  it('should calculate power correctly from current and voltage', () => {
    const profile = getStandardLoadProfile('132kV');
    const loads = buildIEEE485LoadSteps(profile, baseConfig);
    const continuousLoad = loads.find(l => l.description.includes('Continuous'))!;
    // P = I * V / 1000 = 12 * 125 / 1000 = 1.5 kW
    expect(continuousLoad.power).toBeCloseTo(1.5, 2);
  });
});

describe('designSubstationBattery', () => {
  it('should return a valid result for 132kV with 20 breakers', () => {
    const result = designSubstationBattery({
      voltageClass: '132kV',
      breakerCount: 20,
      backupTimeHours: 8,
    });
    expect(result.config.voltageClass).toBe('132kV');
    expect(result.config.dcSystemVoltage).toBe(125);
    expect(result.loadProfile.continuous.totalContinuousA).toBe(12.0);
    expect(result.ieee485Summary.requiredCapacityAh).toBeGreaterThan(0);
    expect(result.ieee485Summary.cellsInSeries).toBeGreaterThan(0);
    expect(result.ieee485Summary.energyCapacityKwh).toBeGreaterThan(0);
  });

  it('should return results for all 6 voltage classes', () => {
    const voltageClasses: VoltageClass[] = ['11kV', '33kV', '66kV', '132kV', '220kV', '500kV'];
    for (const vc of voltageClasses) {
      const profile = STANDARD_LOAD_PROFILES[vc];
      const result = designSubstationBattery({
        voltageClass: vc,
        breakerCount: profile.typicalBreakerRange[0],
        backupTimeHours: profile.defaultBackupTimeHours,
      });
      expect(result.config.voltageClass).toBe(vc);
      expect(result.ieee485Summary.requiredCapacityAh).toBeGreaterThan(0);
    }
  });

  it('should apply DC voltage override', () => {
    const result = designSubstationBattery({
      voltageClass: '132kV',
      breakerCount: 20,
      backupTimeHours: 8,
      dcSystemVoltageOverride: 110,
    });
    expect(result.config.dcSystemVoltage).toBe(110);
    expect(result.loadProfile.dcSystemVoltage).toBe(110);
  });

  it('should apply continuous load overrides', () => {
    const result = designSubstationBattery({
      voltageClass: '132kV',
      breakerCount: 20,
      backupTimeHours: 8,
      continuousLoadOverrides: {
        protectionRelays: 10.0,
      },
    });
    expect(result.loadProfile.continuous.protectionRelays).toBe(10.0);
    // Total should be recalculated
    expect(result.loadProfile.continuous.totalContinuousA).toBeGreaterThan(12.0);
  });

  it('should apply momentary load overrides', () => {
    const result = designSubstationBattery({
      voltageClass: '132kV',
      breakerCount: 20,
      backupTimeHours: 8,
      momentaryLoadOverrides: {
        tripCoilA: 15,
      },
    });
    expect(result.loadProfile.momentary.tripCoilA).toBe(15);
  });

  it('should use default environment, temperature, aging, margin when not specified', () => {
    const result = designSubstationBattery({
      voltageClass: '132kV',
      breakerCount: 20,
      backupTimeHours: 8,
    });
    expect(result.config.environment).toBe('indoor');
    expect(result.config.temperatureCelsius).toBe(25);
    expect(result.config.agingFactor).toBe(1.25);
    expect(result.config.designMargin).toBe(1.10);
  });

  it('should generate recommendations for breaker count below typical range', () => {
    const result = designSubstationBattery({
      voltageClass: '132kV',
      breakerCount: 1,
      backupTimeHours: 8,
    });
    const rec = result.recommendations.find(r => r.includes('below typical range'));
    expect(rec).toBeDefined();
  });

  it('should generate recommendations for breaker count above typical range', () => {
    const result = designSubstationBattery({
      voltageClass: '132kV',
      breakerCount: 50,
      backupTimeHours: 8,
    });
    const rec = result.recommendations.find(r => r.includes('exceeds typical range'));
    expect(rec).toBeDefined();
  });

  it('should generate outdoor environment recommendation', () => {
    const result = designSubstationBattery({
      voltageClass: '132kV',
      breakerCount: 20,
      backupTimeHours: 8,
      environment: 'outdoor',
    });
    const rec = result.recommendations.find(r => r.includes('Outdoor'));
    expect(rec).toBeDefined();
  });

  it('should always include reference values disclaimer', () => {
    const result = designSubstationBattery({
      voltageClass: '132kV',
      breakerCount: 20,
      backupTimeHours: 8,
    });
    const rec = result.recommendations.find(r => r.includes('reference estimates'));
    expect(rec).toBeDefined();
  });

  it('should produce higher capacity for longer backup time', () => {
    const result4h = designSubstationBattery({
      voltageClass: '132kV',
      breakerCount: 20,
      backupTimeHours: 4,
    });
    const result8h = designSubstationBattery({
      voltageClass: '132kV',
      breakerCount: 20,
      backupTimeHours: 8,
    });
    expect(result8h.ieee485Summary.requiredCapacityAh).toBeGreaterThan(
      result4h.ieee485Summary.requiredCapacityAh,
    );
  });

  it('should produce higher capacity for more breakers', () => {
    const result10 = designSubstationBattery({
      voltageClass: '132kV',
      breakerCount: 10,
      backupTimeHours: 8,
    });
    const result30 = designSubstationBattery({
      voltageClass: '132kV',
      breakerCount: 30,
      backupTimeHours: 8,
    });
    expect(result30.ieee485Summary.peakCurrentA).toBeGreaterThan(
      result10.ieee485Summary.peakCurrentA,
    );
  });

  it('should apply temperature correction for cold temperatures', () => {
    const result25 = designSubstationBattery({
      voltageClass: '132kV',
      breakerCount: 20,
      backupTimeHours: 8,
      temperatureCelsius: 25,
    });
    const resultCold = designSubstationBattery({
      voltageClass: '132kV',
      breakerCount: 20,
      backupTimeHours: 8,
      temperatureCelsius: -10,
    });
    expect(resultCold.ieee485Summary.temperatureFactor).toBeGreaterThan(
      result25.ieee485Summary.temperatureFactor,
    );
    expect(resultCold.ieee485Summary.requiredCapacityAh).toBeGreaterThan(
      result25.ieee485Summary.requiredCapacityAh,
    );
  });
});

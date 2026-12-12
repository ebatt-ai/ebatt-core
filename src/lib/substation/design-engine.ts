/**
 * Substation battery system design engine.
 * Orchestrates: config → standard load profile → IEEE 485 input → result.
 *
 * Uses the existing IEEE 485 calculation engine for battery sizing.
 */
import { calculateIEEE485BatterySize } from '@/lib/calculations/server/engine-ieee485';
import type { LoadStep } from '@/lib/calculations/shared/types';
import type {
  VoltageClass,
  StandardLoadProfile,
  SubstationDesignInput,
  SubstationDesignResult,
  SubstationConfig,
  ContinuousLoadProfile,
} from './types';
import {
  STANDARD_LOAD_PROFILES,
  SUBSTATION_DEFAULTS,
} from './constants';

/**
 * Get the standard load profile for a voltage class.
 * Returns a deep copy so callers can mutate without affecting the template.
 */
export function getStandardLoadProfile(voltageClass: VoltageClass): StandardLoadProfile {
  const template = STANDARD_LOAD_PROFILES[voltageClass];
  return {
    ...template,
    continuous: { ...template.continuous },
    momentary: { ...template.momentary },
    typicalBreakerRange: [...template.typicalBreakerRange],
  };
}

/**
 * Apply user overrides to a standard load profile.
 * Recalculates totalContinuousA after merging.
 */
function applyOverrides(
  profile: StandardLoadProfile,
  input: SubstationDesignInput,
): StandardLoadProfile {
  if (input.continuousLoadOverrides) {
    const c = profile.continuous;
    const ov = input.continuousLoadOverrides;
    if (ov.protectionRelays !== undefined) c.protectionRelays = ov.protectionRelays;
    if (ov.controlCircuits !== undefined) c.controlCircuits = ov.controlCircuits;
    if (ov.scadaRtu !== undefined) c.scadaRtu = ov.scadaRtu;
    if (ov.emergencyLighting !== undefined) c.emergencyLighting = ov.emergencyLighting;
    if (ov.alarms !== undefined) c.alarms = ov.alarms;
    c.totalContinuousA = recalcTotalContinuous(c);
  }

  if (input.momentaryLoadOverrides) {
    const m = profile.momentary;
    const ov = input.momentaryLoadOverrides;
    if (ov.tripCoilA !== undefined) m.tripCoilA = ov.tripCoilA;
    if (ov.tripCoilDurationMs !== undefined) m.tripCoilDurationMs = ov.tripCoilDurationMs;
    if (ov.closeCoilA !== undefined) m.closeCoilA = ov.closeCoilA;
    if (ov.closeCoilDurationMs !== undefined) m.closeCoilDurationMs = ov.closeCoilDurationMs;
    if (ov.motorOperatorA !== undefined) m.motorOperatorA = ov.motorOperatorA;
    if (ov.motorOperatorDurationMs !== undefined) m.motorOperatorDurationMs = ov.motorOperatorDurationMs;
  }

  if (input.dcSystemVoltageOverride) {
    profile.dcSystemVoltage = input.dcSystemVoltageOverride;
  }

  return profile;
}

/** Recalculate totalContinuousA from individual continuous loads. */
function recalcTotalContinuous(c: ContinuousLoadProfile): number {
  return Math.round(
    (c.protectionRelays + c.controlCircuits + c.scadaRtu + c.emergencyLighting + c.alarms) * 100,
  ) / 100;
}

/**
 * Build IEEE 485 LoadStep array from a substation load profile.
 *
 * Converts substation loads into the duty cycle format:
 * 1. Continuous load — runs for the full backup duration
 * 2. Momentary breaker trip — short-duration high-current pulse at t=0
 *    (simulates worst-case fault-clearing scenario)
 * 3. Momentary breaker close — short-duration pulse at end of backup
 *    (simulates post-restoration re-energization)
 */
export function buildIEEE485LoadSteps(
  profile: StandardLoadProfile,
  config: SubstationConfig,
): LoadStep[] {
  const backupMinutes = config.backupTimeHours * 60;
  const dcVoltage = config.dcSystemVoltage;
  const loads: LoadStep[] = [];
  let nextId = 1;

  // 1. Continuous load — full backup duration
  const continuousPowerKw = (profile.continuous.totalContinuousA * dcVoltage) / 1000;
  loads.push({
    id: nextId++,
    type: 'dc',
    power: continuousPowerKw,
    current: profile.continuous.totalContinuousA,
    startTime: 0,
    endTime: backupMinutes,
    duration: backupMinutes,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: 'Continuous substation loads (relays, control, SCADA, lighting, alarms)',
  });

  // 2. Breaker trip pulse at t=0 (worst-case fault clearing)
  const tripDurationMin = profile.momentary.tripCoilDurationMs / 60000;
  const tripCurrentTotal = profile.momentary.tripCoilA * config.breakerCount;
  const tripPowerKw = (tripCurrentTotal * dcVoltage) / 1000;

  if (tripCurrentTotal > 0 && tripDurationMin > 0) {
    loads.push({
      id: nextId++,
      type: 'dc',
      power: tripPowerKw,
      current: tripCurrentTotal,
      startTime: 0,
      endTime: Math.max(tripDurationMin, 0.01),
      duration: Math.max(tripDurationMin, 0.01),
      powerFactor: 1,
      inverterEfficiency: 1,
      description: `Breaker trip coils (${config.breakerCount} breakers × ${profile.momentary.tripCoilA}A)`,
    });
  }

  // 3. Breaker close pulse near end of backup (re-energization)
  const closeDurationMin = profile.momentary.closeCoilDurationMs / 60000;
  const closeCurrentTotal = profile.momentary.closeCoilA * config.breakerCount;
  const closePowerKw = (closeCurrentTotal * dcVoltage) / 1000;

  if (closeCurrentTotal > 0 && closeDurationMin > 0) {
    const closeStart = backupMinutes - closeDurationMin;
    loads.push({
      id: nextId++,
      type: 'dc',
      power: closePowerKw,
      current: closeCurrentTotal,
      startTime: Math.max(closeStart, 0),
      endTime: backupMinutes,
      duration: Math.max(closeDurationMin, 0.01),
      powerFactor: 1,
      inverterEfficiency: 1,
      description: `Breaker close coils (${config.breakerCount} breakers × ${profile.momentary.closeCoilA}A)`,
    });
  }

  // 4. Motor operator load (if applicable)
  const motorDurationMin = profile.momentary.motorOperatorDurationMs / 60000;
  if (profile.momentary.motorOperatorA > 0 && motorDurationMin > 0) {
    const motorCurrent = profile.momentary.motorOperatorA * config.breakerCount;
    const motorPowerKw = (motorCurrent * dcVoltage) / 1000;
    loads.push({
      id: nextId++,
      type: 'dc',
      power: motorPowerKw,
      current: motorCurrent,
      startTime: 0,
      endTime: Math.max(motorDurationMin, 0.01),
      duration: Math.max(motorDurationMin, 0.01),
      powerFactor: 1,
      inverterEfficiency: 1,
      description: `Motor operators (${config.breakerCount} × ${profile.momentary.motorOperatorA}A)`,
    });
  }

  return loads;
}

/** Generate substation-specific recommendations. */
function generateRecommendations(
  config: SubstationConfig,
  profile: StandardLoadProfile,
): string[] {
  const recs: string[] = [];

  // Breaker count outside typical range
  const [minBreakers, maxBreakers] = profile.typicalBreakerRange;
  if (config.breakerCount < minBreakers) {
    recs.push(
      `Breaker count (${config.breakerCount}) is below typical range for ${config.voltageClass} substations (${minBreakers}–${maxBreakers}). Verify configuration.`,
    );
  }
  if (config.breakerCount > maxBreakers) {
    recs.push(
      `Breaker count (${config.breakerCount}) exceeds typical range for ${config.voltageClass} substations (${minBreakers}–${maxBreakers}). Consider multiple DC systems.`,
    );
  }

  // Environment warnings
  if (config.environment === 'outdoor') {
    recs.push('Outdoor installation — ensure battery enclosure has NEMA 3R or IP55 rating minimum.');
  }

  // Temperature warnings
  if (config.temperatureCelsius < 0) {
    recs.push(
      `Sub-zero temperature (${config.temperatureCelsius}°C) — use cold-rated batteries and heated enclosure.`,
    );
  }
  if (config.temperatureCelsius > 40) {
    recs.push(
      `High ambient temperature (${config.temperatureCelsius}°C) — battery life significantly reduced. Consider controlled environment.`,
    );
  }

  recs.push('Load profile values are reference estimates. Verify against actual project requirements.');

  return recs;
}

/**
 * Design a substation battery system.
 *
 * Orchestrates: input → standard profile → overrides → IEEE 485 → result.
 */
export function designSubstationBattery(
  input: SubstationDesignInput,
): SubstationDesignResult {
  // 1. Get standard profile and apply overrides
  const profile = getStandardLoadProfile(input.voltageClass);
  applyOverrides(profile, input);

  // 2. Build config
  const config: SubstationConfig = {
    voltageClass: input.voltageClass,
    dcSystemVoltage: profile.dcSystemVoltage,
    breakerCount: input.breakerCount,
    environment: input.environment ?? SUBSTATION_DEFAULTS.ENVIRONMENT,
    temperatureCelsius: input.temperatureCelsius ?? SUBSTATION_DEFAULTS.TEMPERATURE_CELSIUS,
    backupTimeHours: input.backupTimeHours,
    agingFactor: input.agingFactor ?? SUBSTATION_DEFAULTS.AGING_FACTOR,
    designMargin: input.designMargin ?? SUBSTATION_DEFAULTS.DESIGN_MARGIN,
  };

  // 3. Build IEEE 485 load steps
  const loadSteps = buildIEEE485LoadSteps(profile, config);

  // 4. Run IEEE 485 calculation
  const ieee485Result = calculateIEEE485BatterySize(
    loadSteps,
    SUBSTATION_DEFAULTS.BATTERY_TYPE,
    config.temperatureCelsius,
    config.designMargin,
    config.dcSystemVoltage,
  );

  if (!ieee485Result) {
    return {
      config,
      loadProfile: profile,
      ieee485Summary: {
        requiredCapacityAh: 0,
        cellsInSeries: 0,
        energyCapacityKwh: 0,
        temperatureFactor: 1,
        peakCurrentA: 0,
        avgCurrentA: 0,
        totalDurationHours: config.backupTimeHours,
        warnings: ['IEEE 485 calculation returned no result — check load inputs'],
        complianceNotes: [],
      },
      recommendations: ['Calculation failed. Verify load profile values.'],
    };
  }

  // 5. Build result
  return {
    config,
    loadProfile: profile,
    ieee485Summary: {
      requiredCapacityAh: ieee485Result.requiredCellCapacity,
      cellsInSeries: ieee485Result.cellsInSeries,
      energyCapacityKwh: ieee485Result.energyCapacity,
      temperatureFactor: ieee485Result.temperatureFactor,
      peakCurrentA: ieee485Result.peakCurrent,
      avgCurrentA: ieee485Result.avgCurrent,
      totalDurationHours: ieee485Result.totalDurationHours,
      warnings: ieee485Result.warnings,
      complianceNotes: ieee485Result.complianceNotes,
    },
    recommendations: generateRecommendations(config, profile),
  };
}

/**
 * Constants for substation battery system design.
 * Standard load profiles per voltage class based on industry practice.
 *
 * DISCLAIMER: These are reference values based on typical utility industry
 * practice. Actual loads vary by manufacturer and installation. Always
 * verify against project-specific requirements.
 */
import type {
  VoltageClass,
  StandardLoadProfile,
  SubstationEnvironment,
} from './types';

/**
 * Standard load profiles per voltage class.
 *
 * Sources: Typical utility substation DC load surveys, IEEE 485
 * application guides. Values are representative — not from a
 * specific verified standard document.
 */
export const STANDARD_LOAD_PROFILES: Record<VoltageClass, StandardLoadProfile> = {
  '11kV': {
    voltageClass: '11kV',
    dcSystemVoltage: 48,
    continuous: {
      protectionRelays: 0.5,
      controlCircuits: 0.3,
      scadaRtu: 0.5,
      emergencyLighting: 0.4,
      alarms: 0.3,
      totalContinuousA: 2.0,
    },
    momentary: {
      tripCoilA: 10,
      tripCoilDurationMs: 100,
      closeCoilA: 50,
      closeCoilDurationMs: 200,
      simultaneousBreakers: 2,
      motorOperatorA: 0,
      motorOperatorDurationMs: 0,
    },
    defaultBackupTimeHours: 4,
    typicalBreakerRange: [2, 6],
  },
  '33kV': {
    voltageClass: '33kV',
    dcSystemVoltage: 125,
    continuous: {
      protectionRelays: 1.5,
      controlCircuits: 1.0,
      scadaRtu: 1.0,
      emergencyLighting: 0.8,
      alarms: 0.7,
      totalContinuousA: 5.0,
    },
    momentary: {
      tripCoilA: 10,
      tripCoilDurationMs: 100,
      closeCoilA: 50,
      closeCoilDurationMs: 200,
      simultaneousBreakers: 3,
      motorOperatorA: 5,
      motorOperatorDurationMs: 500,
    },
    defaultBackupTimeHours: 6,
    typicalBreakerRange: [6, 12],
  },
  '66kV': {
    voltageClass: '66kV',
    dcSystemVoltage: 125,
    continuous: {
      protectionRelays: 2.5,
      controlCircuits: 2.0,
      scadaRtu: 1.5,
      emergencyLighting: 1.0,
      alarms: 1.0,
      totalContinuousA: 8.0,
    },
    momentary: {
      tripCoilA: 10,
      tripCoilDurationMs: 100,
      closeCoilA: 50,
      closeCoilDurationMs: 200,
      simultaneousBreakers: 4,
      motorOperatorA: 8,
      motorOperatorDurationMs: 500,
    },
    defaultBackupTimeHours: 6,
    typicalBreakerRange: [10, 20],
  },
  '132kV': {
    voltageClass: '132kV',
    dcSystemVoltage: 125,
    continuous: {
      protectionRelays: 3.5,
      controlCircuits: 3.0,
      scadaRtu: 2.0,
      emergencyLighting: 1.5,
      alarms: 2.0,
      totalContinuousA: 12.0,
    },
    momentary: {
      tripCoilA: 10,
      tripCoilDurationMs: 100,
      closeCoilA: 50,
      closeCoilDurationMs: 200,
      simultaneousBreakers: 5,
      motorOperatorA: 10,
      motorOperatorDurationMs: 500,
    },
    defaultBackupTimeHours: 8,
    typicalBreakerRange: [15, 30],
  },
  '220kV': {
    voltageClass: '220kV',
    dcSystemVoltage: 250,
    continuous: {
      protectionRelays: 4.5,
      controlCircuits: 3.5,
      scadaRtu: 3.0,
      emergencyLighting: 2.0,
      alarms: 2.0,
      totalContinuousA: 15.0,
    },
    momentary: {
      tripCoilA: 10,
      tripCoilDurationMs: 100,
      closeCoilA: 50,
      closeCoilDurationMs: 200,
      simultaneousBreakers: 6,
      motorOperatorA: 15,
      motorOperatorDurationMs: 500,
    },
    defaultBackupTimeHours: 8,
    typicalBreakerRange: [20, 40],
  },
  '500kV': {
    voltageClass: '500kV',
    dcSystemVoltage: 250,
    continuous: {
      protectionRelays: 8.0,
      controlCircuits: 6.0,
      scadaRtu: 4.0,
      emergencyLighting: 3.5,
      alarms: 3.5,
      totalContinuousA: 25.0,
    },
    momentary: {
      tripCoilA: 10,
      tripCoilDurationMs: 100,
      closeCoilA: 50,
      closeCoilDurationMs: 200,
      simultaneousBreakers: 8,
      motorOperatorA: 20,
      motorOperatorDurationMs: 500,
    },
    defaultBackupTimeHours: 8,
    typicalBreakerRange: [30, 60],
  },
} as const;

/** All supported voltage classes in ascending order. */
export const VOLTAGE_CLASSES: VoltageClass[] = [
  '11kV', '33kV', '66kV', '132kV', '220kV', '500kV',
];

/** Default design parameters for substation battery systems. */
export const SUBSTATION_DEFAULTS = {
  /** IEEE 485 aging factor for VRLA batteries. */
  AGING_FACTOR: 1.25,
  /** Design margin (10% — typical for substations). */
  DESIGN_MARGIN: 1.10,
  /** Default battery chemistry for substations. */
  BATTERY_TYPE: 'vrla' as const,
  /** Default environment type. */
  ENVIRONMENT: 'indoor' as const,
  /** Default ambient temperature (Celsius). */
  TEMPERATURE_CELSIUS: 25,
} as const;

/** Temperature ranges per environment type (Celsius). */
export const ENVIRONMENT_TEMPERATURE_RANGES: Record<
  SubstationEnvironment,
  { min: number; max: number; typical: number }
> = {
  indoor: { min: 5, max: 40, typical: 25 },
  outdoor: { min: -20, max: 50, typical: 25 },
  controlled: { min: 18, max: 28, typical: 22 },
};

/** Breaker count limits for validation. */
export const BREAKER_LIMITS = {
  MIN: 1,
  MAX: 100,
} as const;

/** Backup time limits for validation (hours). */
export const BACKUP_TIME_LIMITS = {
  MIN: 1,
  MAX: 24,
} as const;

/**
 * Type definitions for substation battery system design.
 * Covers voltage classes 11kV–500kV with standard DC load profiles.
 */

/** Transmission/distribution voltage classes for substations. */
export type VoltageClass = '11kV' | '33kV' | '66kV' | '132kV' | '220kV' | '500kV';

/** Substation operating environment. */
export type SubstationEnvironment = 'indoor' | 'outdoor' | 'controlled';

/** Standard continuous DC loads for a substation. */
export interface ContinuousLoadProfile {
  /** Protection relay auxiliary supply (A). */
  protectionRelays: number;
  /** Control and indication circuits (A). */
  controlCircuits: number;
  /** SCADA RTU and communications (A). */
  scadaRtu: number;
  /** Emergency lighting (A). */
  emergencyLighting: number;
  /** Alarm and annunciation panels (A). */
  alarms: number;
  /** Total continuous load (A). */
  totalContinuousA: number;
}

/** Standard momentary DC loads for a substation. */
export interface MomentaryLoadProfile {
  /** Breaker trip coil current (A). */
  tripCoilA: number;
  /** Breaker trip coil duration (ms). */
  tripCoilDurationMs: number;
  /** Breaker close coil current (A). */
  closeCoilA: number;
  /** Breaker close coil duration (ms). */
  closeCoilDurationMs: number;
  /** Number of breakers that may operate simultaneously. */
  simultaneousBreakers: number;
  /** Motor-operated disconnect current (A), if applicable. */
  motorOperatorA: number;
  /** Motor-operated disconnect duration (ms). */
  motorOperatorDurationMs: number;
}

/** Standard load profile for a voltage class. */
export interface StandardLoadProfile {
  voltageClass: VoltageClass;
  dcSystemVoltage: number;
  continuous: ContinuousLoadProfile;
  momentary: MomentaryLoadProfile;
  /** Default backup time in hours. */
  defaultBackupTimeHours: number;
  /** Typical breaker count range [min, max]. */
  typicalBreakerRange: [number, number];
}

/** Configuration for a specific substation design. */
export interface SubstationConfig {
  voltageClass: VoltageClass;
  dcSystemVoltage: number;
  breakerCount: number;
  environment: SubstationEnvironment;
  /** Ambient temperature in Celsius. */
  temperatureCelsius: number;
  /** Backup duration in hours. */
  backupTimeHours: number;
  /** Aging factor (default 1.25). */
  agingFactor: number;
  /** Design margin multiplier (default 1.10–1.15). */
  designMargin: number;
}

/** Input for the substation design engine. */
export interface SubstationDesignInput {
  voltageClass: VoltageClass;
  breakerCount: number;
  backupTimeHours: number;
  environment?: SubstationEnvironment;
  temperatureCelsius?: number;
  agingFactor?: number;
  designMargin?: number;
  /** Override DC system voltage (default derived from voltage class). */
  dcSystemVoltageOverride?: number;
  /** Override continuous loads (partial — merged with standard profile). */
  continuousLoadOverrides?: Partial<Omit<ContinuousLoadProfile, 'totalContinuousA'>>;
  /** Override momentary loads (partial — merged with standard profile). */
  momentaryLoadOverrides?: Partial<Omit<MomentaryLoadProfile, 'simultaneousBreakers'>>;
}

/** Result from the substation design engine. */
export interface SubstationDesignResult {
  /** Substation config used for the design. */
  config: SubstationConfig;
  /** Standard load profile (with any overrides applied). */
  loadProfile: StandardLoadProfile;
  /** IEEE 485 sizing result summary. */
  ieee485Summary: {
    requiredCapacityAh: number;
    cellsInSeries: number;
    energyCapacityKwh: number;
    temperatureFactor: number;
    peakCurrentA: number;
    avgCurrentA: number;
    totalDurationHours: number;
    warnings: string[];
    complianceNotes: string[];
  };
  /** Substation-specific recommendations. */
  recommendations: string[];
}

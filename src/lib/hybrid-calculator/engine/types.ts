/**
 * Hybrid Energy Calculator Engine — Shared Types
 *
 * All interfaces and enums for the CENTAUR hybrid power system simulation engine.
 * Based on academic papers (KiBaM, Aguiar TAG, HDKR).
 */

// ── Enums ──────────────────────────────────────────────────────────────────

export enum TopologyType {
  GENERATOR_ONLY = 1,
  PV_GENERATOR = 2,
  PV_BATTERY = 3,
  PV_BATTERY_GENERATOR = 4,
}

export type ControlMode = 1 | 2 | 3 | 4;

export type PVCoupling = 'AC' | 'DC';

export type Hemisphere = 'north' | 'south';

// ── Load Model ─────────────────────────────────────────────────────────────

export interface LoadModelParams {
  /** 24 hourly average summer loads (kW) */
  summerLoad: number[];
  /** 24 hourly average winter loads (kW) */
  winterLoad: number[];
  /** Summer standard deviation (kW) */
  summerSigma: number;
  /** Winter standard deviation (kW) */
  winterSigma: number;
  hemisphere: Hemisphere;
  /** Optional daily window added to both seasonal profiles (EBATT-685) */
  window?: LoadWindow;
}

/** Constant daily load in [startHour, endHour); wraps past midnight when start > end (EBATT-685) */
export interface LoadWindow {
  /** Load added in the window (kW) */
  powerKw: number;
  /** First hour of day in the window (0-23) */
  startHour: number;
  /** First hour of day after the window (0-23) */
  endHour: number;
}

/** Inverter-charger continuous AC rating; topology 3 with DC-coupled PV only (EBATT-685 A3) */
export interface InverterParams {
  /** Continuous AC output rating (W) */
  continuousW: number;
}

// ── Battery (KiBaM) ────────────────────────────────────────────────────────

export interface BatteryParams {
  /** Number of battery units in parallel */
  nBatt: number;
  /** Nominal DC bus voltage (V) */
  vDc: number;
  /** Discharge/charge currents for constant estimation (A) */
  currents: number[];
  /** Associated times for constant estimation (hours) */
  times: number[];
  /** Minimum state of charge (fraction, 0-1) */
  socMin: number;
  /** Cycle-charging target SoC (fraction, 0-1) */
  socCyc: number;
  /** Initial state of charge (fraction, 0-1) */
  soc0: number;
  /** DC-DC converter efficiency (fraction) */
  effConv: number;
  /** Battery power setpoint for Mode 4 (W) */
  pSet: number;
  /** Battery time setpoint for Mode 4 [start_hour, stop_hour] */
  tSet: [number, number];
  /**
   * Rated capacity per parallel string at vDc (Ah); the bank is ratedAh × nBatt.
   * Exclusive with ratedKwh (EBATT-685 A5)
   */
  ratedAh?: number;
  /**
   * Rated nameplate (nominal) energy per parallel string (kWh), converted to Ah at
   * vDc. Nameplate, not usable energy: socMin applies on top. Exclusive with ratedAh
   * (EBATT-685 A5)
   */
  ratedKwh?: number;
}

export interface BatteryConstants {
  /** Rate constant */
  k: number;
  /** Capacity ratio */
  c: number;
  /** Maximum charge capacity (Ah) */
  qmax: number;
}

export interface BatteryStepParams {
  /** Available charge (Ah) */
  q1: number;
  /** Bound charge (Ah) */
  q2: number;
  /** Rate constant */
  k: number;
  /** Capacity ratio */
  c: number;
  /** Maximum charge (Ah) */
  qmax: number;
  /** Charge(-)/discharge(+) current (A) */
  current: number;
  /** Time step (hours) */
  dt: number;
}

export interface BatteryStepResult {
  /** Available charge at next step (Ah) */
  q1: number;
  /** Bound charge at next step (Ah) */
  q2: number;
  /** Wasted current if max charging reached (A) */
  wastedCurrent: number;
}

export interface EstimateConstantsParams {
  /** Initial guess [k0, c0, qmax0] */
  initialGuess: [number, number, number];
  /** Discharge/charge currents (A) */
  currents: number[];
  /** Associated times (hours) */
  times: number[];
  /** Error tolerance for convergence */
  errorTolerance: number;
  /** Maximum Gauss-Newton iterations */
  maxIterations: number;
}

export interface EstimateConstantsResult {
  constants: [number, number, number];
  converged: boolean;
  iterations: number;
  error: number;
}

// ── Solar / PV ─────────────────────────────────────────────────────────────

export interface SolarParams {
  /** Monthly mean clearness indices (12 values, 0-1) */
  monthlyKtm: number[];
  /** Monthly mean ambient temperatures (12 values, °C) */
  ambientTemp: number[];
  /** Module derating coefficient — electrical (fraction) */
  kE: number;
  /** Module derating coefficient — mismatch (fraction) */
  kM: number;
  /** PV rated power at STC (W) */
  pStc: number;
  /** Inverter rated power (W) */
  pInv: number;
  /** Temperature coefficient of power (%/°C → fraction/°C) */
  gamma: number;
  /** Overall PV system efficiency (fraction) */
  effPv: number;
  /** PV coupling type */
  pvCoupling: PVCoupling;
  /** Panel tilt angle (degrees) */
  tilt: number;
  /** Panel azimuth angle (degrees) */
  azimuth: number;
  /** Ground albedo (0-1) */
  albedo: number;
}

export interface SolarOutput {
  /** 8760 hourly horizontal irradiance (W/m²) */
  G0: number[];
  /** 8760 hourly clearness indices */
  kt: number[];
}

export interface HDKRParams {
  /** Horizontal irradiance (8760 values, W/m²) */
  G0: number[];
  /** Clearness indices (8760 values) */
  kt: number[];
  /** Site latitude (degrees) */
  latitude: number;
  /** Panel tilt (degrees) */
  tilt: number;
  /** Panel azimuth (degrees) */
  azimuth: number;
  /** Ground albedo (0-1) */
  albedo: number;
}

// ── Generator ──────────────────────────────────────────────────────────────

export interface GeneratorParams {
  /** Number of generators */
  nGen: number;
  /** Rated power per generator (kW) */
  pGen: number;
  /** Minimum loading fraction (0-1) */
  lMin: number;
  /** Fuel consumption rate (L/kWh) */
  eFuel: number;
  /** Charging efficiency when generator charges battery (fraction) */
  chgEff: number;
  /** Fixed fuel cost ($/L) */
  cFuel: number;
}

// ── Simulation ─────────────────────────────────────────────────────────────

export interface SystemConfig {
  topology: TopologyType;
  controlMode: ControlMode;
  /** Site latitude (degrees, negative = south) */
  latitude: number;
}

export interface SimulationInput {
  system: SystemConfig;
  load: LoadModelParams;
  pv?: SolarParams;
  battery?: BatteryParams;
  generator?: GeneratorParams;
  /** Optional inverter continuous-load limit, topology 3 with DC-coupled PV (EBATT-685 A3) */
  inverter?: InverterParams;
  /** PRNG seed for reproducibility */
  seed: number;
}

/**
 * Verification outputs (EBATT-685, 08 §4.2). Optional on SimulationSummary
 * because summaries stored before EBATT-685 (hybrid_simulations.summary_json)
 * lack them.
 */
export interface ReliabilityMetrics {
  /**
   * Lowest battery SoC (%) at any hour end, q[1..8760]; absent without a battery.
   * Basis: (q1 + q2) / qmax × 100 — the same basis as `socMin`, not a
   * percentage of rated Ah (operator amendment A6).
   */
  minSocPct?: number;
  /** Hours whose unsupplied power exceeds LOSS_OF_LOAD_THRESHOLD_W */
  lossOfLoadHours: number;
  /** Unsupplied energy per calendar month (kWh), 12 values, January first */
  monthlyUnmetKwh: number[];
  /** Demand per calendar month (kWh), 12 values, January first */
  monthlyDemandKwh: number[];
}

export interface SimulationSummary extends Partial<ReliabilityMetrics> {
  /** Total annual energy demand (kWh) */
  totalEnergyDemand: number;
  /** Total unsupplied energy (kWh) */
  energyUnsupplied: number;
  /** Percentage of demand unsupplied */
  unsuppliedPercent: number;
  pvOutput?: {
    totalGHI: number;
    totalIncident: number;
    totalPV: number;
    usefulPV: number;
    excessPV: number;
  };
  /** Battery energy supplied (kWh) */
  batterySupplied?: number;
  generatorOutput?: {
    loadSupplied: number;
    excessGen: number;
    fuelUsed: number;
  };
}

export interface SimulationOutput {
  topology: { id: number; name: string };
  /** 8760 hourly load demand (W) */
  hourlyLoad: number[];
  /** 8760 hourly GHI (W/m²) */
  hourlyG0?: number[];
  /** 8760 hourly PV output (W) */
  hourlyPV?: number[];
  /** 8761 hourly battery SoC (%) — includes initial state */
  hourlySoC?: number[];
  /** 8760 hourly generator output (W) */
  hourlyGenerator?: number[];
  /** 8760 hourly unsupplied power (W) */
  hourlyUnsupplied?: number[];
  /** 8760 hourly excess PV (W) */
  hourlyExcessPV?: number[];
  /** 8760 hourly excess generator (W) */
  hourlyExcessGen?: number[];
  summary: SimulationSummary;
}

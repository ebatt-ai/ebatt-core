/**
 * Simulation Input Builder — EBATT-944 Sprint 1
 *
 * Extracted verbatim from `sizing-rules.ts` (EBATT-109 Sprint 1) so the file
 * leaves the 300-line cap and Sprint 3 can rebuild the battery from the CYC-1
 * bank without touching the sizing heuristics. Behaviour is unchanged.
 */

import type {
  SimulationInput,
  BatteryParams,
  SolarParams,
  GeneratorParams,
  Hemisphere,
} from '../engine/types';
import { TopologyType } from '../engine/types';
import { DEFAULT_FUEL_CONSUMPTION_L_PER_KWH } from './sizing-rules';
import type { QuickDesignBatterySizing } from './types';

// ── Constants ─────────────────────────────────────────────────────────────

/** Default DC-DC converter efficiency */
const DC_CONVERTER_EFFICIENCY = 0.94;

/** Default PV derating factors */
const PV_ENVIRONMENTAL_DERATING = 0.90;
const PV_MISMATCH_DERATING = 0.95;
const PV_TEMP_COEFFICIENT = 0.0038;

/** Default solar panel parameters */
const DEFAULT_ALBEDO = 0.20;

// ── SimulationInput Builder ───────────────────────────────────────────────

/**
 * Build a complete SimulationInput from sized components.
 *
 * Sprint 3: the battery is the CYC-1 bank (`battery`), not a kWh scalar, so the
 * engine body and the bank are sized by the same source (EBATT-944 §4.4).
 */
export function buildSimulationInput(params: {
  scaledSummerLoads: number[];
  scaledWinterLoads: number[];
  latitude: number;
  pvWatts: number;
  battery: BatteryParams;
  generatorKW: number;
  controlMode: 1 | 2;
  solarData?: { monthlyKtm: number[]; ambientTemp: number[] };
  fuelCostPerLitre: number;
}): SimulationInput {
  const {
    scaledSummerLoads, scaledWinterLoads, latitude,
    pvWatts, battery, generatorKW, controlMode,
    solarData, fuelCostPerLitre,
  } = params;

  const hemisphere: Hemisphere = latitude >= 0 ? 'north' : 'south';

  const summerSigma = computeLoadSigma(scaledSummerLoads);
  const winterSigma = computeLoadSigma(scaledWinterLoads);

  const optimalTilt = Math.abs(latitude);

  const input: SimulationInput = {
    system: {
      topology: TopologyType.PV_BATTERY_GENERATOR,
      controlMode,
      latitude,
    },
    load: {
      summerLoad: scaledSummerLoads,
      winterLoad: scaledWinterLoads,
      summerSigma,
      winterSigma,
      hemisphere,
    },
    pv: buildPVParams(pvWatts, optimalTilt, latitude, solarData),
    battery,
    generator: buildGeneratorParams(generatorKW, fuelCostPerLitre),
    seed: 42,
  };

  return input;
}

function computeLoadSigma(loads: number[]): number {
  const mean = loads.reduce((s, v) => s + v, 0) / loads.length;
  return Math.max(0.1, mean * 0.05);
}

function buildPVParams(
  pvWatts: number,
  tilt: number,
  latitude: number,
  solarData?: { monthlyKtm: number[]; ambientTemp: number[] },
): SolarParams {
  const monthlyKtm = solarData?.monthlyKtm ?? estimateMonthlyKtm(latitude);
  const ambientTemp = solarData?.ambientTemp ?? estimateMonthlyTemp(latitude);

  return {
    monthlyKtm,
    ambientTemp,
    kE: PV_ENVIRONMENTAL_DERATING,
    kM: PV_MISMATCH_DERATING,
    pStc: pvWatts,
    pInv: Math.round(pvWatts * 0.9),
    gamma: PV_TEMP_COEFFICIENT,
    effPv: 0.95,
    pvCoupling: 'DC',
    tilt: Math.min(Math.max(tilt, 5), 45),
    azimuth: latitude >= 0 ? 180 : 0,
    albedo: DEFAULT_ALBEDO,
  };
}

/**
 * Build the KiBaM battery body from the CYC-1 bank. The five-point relative
 * discharge curve is unchanged; the unit count, bus voltage and SoC floor come
 * from the CYC-1 projection, so `max(current × time)` equals the per-unit Ah and
 * `estimateBatteryCapacityKWh` returns `batteryKWh` (EBATT-944 §4.4).
 */
export function buildBatteryParams(sizing: QuickDesignBatterySizing): BatteryParams {
  const perUnitAh = sizing.installedAh / sizing.nBatt;
  const c10Current = perUnitAh / 10;
  const currents = [
    c10Current * 6,
    c10Current * 2.6,
    c10Current * 1.8,
    c10Current * 1.2,
    c10Current,
  ];
  const times = [1, 3, 5, 8, 10];

  return {
    nBatt: sizing.nBatt,
    vDc: sizing.systemVoltage,
    currents,
    times,
    socMin: sizing.socMin,
    socCyc: 0.80,
    soc0: 1.0,
    effConv: DC_CONVERTER_EFFICIENCY,
    pSet: 80000,
    tSet: [9, 15],
  };
}

function buildGeneratorParams(
  generatorKW: number,
  fuelCostPerLitre: number,
): GeneratorParams {
  return {
    nGen: 1,
    pGen: generatorKW,
    lMin: 0.40,
    eFuel: DEFAULT_FUEL_CONSUMPTION_L_PER_KWH,
    chgEff: 0.95,
    cFuel: fuelCostPerLitre,
  };
}

// ── Solar/Climate Estimation ──────────────────────────────────────────────

/**
 * Estimate monthly clearness indices from latitude.
 * Simple model: higher at equator, seasonal variation at higher latitudes.
 */
export function estimateMonthlyKtm(latitude: number): number[] {
  const absLat = Math.abs(latitude);
  const baseKtm = 0.55 - 0.15 * (absLat / 60);
  const seasonalAmplitude = 0.08 * (absLat / 60);
  const phaseShift = latitude >= 0 ? 0 : 6;

  return Array.from({ length: 12 }, (_, month) => {
    const seasonal = seasonalAmplitude * Math.cos(
      2 * Math.PI * (month - phaseShift) / 12,
    );
    return Math.max(0.3, Math.min(0.7, baseKtm + seasonal));
  });
}

/**
 * Estimate monthly ambient temperatures from latitude.
 */
export function estimateMonthlyTemp(latitude: number): number[] {
  const absLat = Math.abs(latitude);
  const baseTemp = 30 - 0.4 * absLat;
  const seasonalAmplitude = 0.2 * absLat;
  const phaseShift = latitude >= 0 ? 0 : 6;

  return Array.from({ length: 12 }, (_, month) => {
    const seasonal = seasonalAmplitude * Math.cos(
      2 * Math.PI * (month - 6 - phaseShift) / 12,
    );
    return baseTemp + seasonal;
  });
}

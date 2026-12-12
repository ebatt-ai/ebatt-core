/**
 * Hybrid Energy Calculator — Form Defaults
 *
 * Default values sourced from Django CENTAUR hybrid_calculator/models.py
 * and forms.py initialization constants (HLFS_INIT, MSFS_INIT, BCFS_INIT).
 */

import type { ControlMode, PVCoupling } from './engine/types';
import type {
  HybridFormState,
  PVFormState,
  BatteryFormState,
  GeneratorFormState,
} from './form-types';

// ── Django HLFS_INIT: 24-hour telecom-style load profile (kW) ──────────────

export const DEFAULT_SUMMER_LOADS: number[] = [
  43.9, 40.8, 40.9, 40.4, 40.2, 43.9, 45.2, 35.2,
  34.0, 32.1, 31.1, 31.3, 30.9, 33.1, 32.1, 32.2,
  32.2, 34.5, 56.8, 58.5, 59.3, 55.8, 51.9, 48.4,
];

export const DEFAULT_WINTER_LOADS: number[] = [
  43.9, 40.8, 40.9, 40.4, 40.2, 43.9, 43.2, 35.2,
  34.0, 32.1, 31.1, 31.3, 30.9, 33.1, 32.1, 32.2,
  32.2, 34.5, 56.8, 58.5, 59.3, 55.8, 51.9, 48.4,
];

// ── Django MSFS_INIT: 12-month tropical solar defaults ─────────────────────

export const DEFAULT_MONTHLY_CLEARNESS: number[] = [
  0.448, 0.447, 0.471, 0.484, 0.499, 0.501,
  0.501, 0.510, 0.509, 0.478, 0.453, 0.443,
];

export const DEFAULT_MONTHLY_TEMPS: number[] = [
  25.59, 25.65, 25.84, 26.09, 26.18, 25.99,
  25.86, 26.08, 26.22, 26.15, 25.81, 25.66,
];

// ── Django BCFS_INIT: 5-point battery discharge characteristics ─────────────

export const DEFAULT_DISCHARGE_HOURS: number[] = [1, 3, 5, 8, 10];
export const DEFAULT_DISCHARGE_CURRENTS: number[] = [600, 260, 180, 120, 100.2];

// ── Component defaults (from Django models.py field defaults) ───────────────

export const DEFAULT_PV: PVFormState = {
  dcOutput: '175000',
  coupling: 'DC' as PVCoupling,
  acOutput: '150000',
  powerTempCoefficient: '0.38',
  environmentalDerating: '90',
  manufacturerToleranceDerating: '95',
  efficiency: '95',
  tilt: '10',
  azimuth: '180',
  albedo: '20',
  monthlyClearness: DEFAULT_MONTHLY_CLEARNESS.map(String),
  monthlyTemps: DEFAULT_MONTHLY_TEMPS.map(String),
};

export const DEFAULT_BATTERY: BatteryFormState = {
  numBatteries: '2',
  nominalCapacity: '1000',
  nominalVoltage: '48',
  efficiency: '94',
  initialCharge: '100',
  minCharge: '30',
  chargeSetpoint: '80',
  pvOutputSetpoint: '80000',
  rampStartTime: '9',
  rampStopTime: '15',
  dischargeHours: DEFAULT_DISCHARGE_HOURS.map(String),
  dischargeCurrents: DEFAULT_DISCHARGE_CURRENTS.map(String),
};

export const DEFAULT_GENERATOR: GeneratorFormState = {
  numGenerators: '1',
  nominalCapacity: '60',
  minLoading: '40',
  fuelEfficiency: '0.27',
  chargerEfficiency: '95',
};

// ── Full default form state ─────────────────────────────────────────────────

export function createDefaultFormState(): HybridFormState {
  return {
    topology: null,
    latitude: '',
    longitude: '',
    controlMode: 1 as ControlMode,
    summerLoads: DEFAULT_SUMMER_LOADS.map(String),
    winterLoads: DEFAULT_WINTER_LOADS.map(String),
    summerSigma: '0.1',
    winterSigma: '0.1',
    loadPreset: 'telecom',
    pv: { ...DEFAULT_PV, monthlyClearness: [...DEFAULT_PV.monthlyClearness], monthlyTemps: [...DEFAULT_PV.monthlyTemps] },
    battery: { ...DEFAULT_BATTERY, dischargeHours: [...DEFAULT_BATTERY.dischargeHours], dischargeCurrents: [...DEFAULT_BATTERY.dischargeCurrents] },
    generator: { ...DEFAULT_GENERATOR },
    cyclingSizing: null,
  };
}

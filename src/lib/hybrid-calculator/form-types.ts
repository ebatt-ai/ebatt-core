/**
 * Hybrid Energy Calculator — Form State Types
 *
 * TypeScript interfaces for the multi-step form wizard.
 * String values for form inputs; converted to numbers before API submission.
 */

import type { TopologyType, ControlMode, PVCoupling } from './engine/types';
import type { QuickDesignBatterySizing } from './auto-sizer/types';

// ── Topology helpers ────────────────────────────────────────────────────────

/** Maps topology to which component sections are required */
export interface TopologySections {
  pv: boolean;
  battery: boolean;
  generator: boolean;
}

export function getRequiredSections(topology: TopologyType | null): TopologySections {
  switch (topology) {
    case 1: // GENERATOR_ONLY
      return { pv: false, battery: false, generator: true };
    case 2: // PV_GENERATOR
      return { pv: true, battery: false, generator: true };
    case 3: // PV_BATTERY
      return { pv: true, battery: true, generator: false };
    case 4: // PV_BATTERY_GENERATOR
      return { pv: true, battery: true, generator: true };
    default:
      return { pv: false, battery: false, generator: false };
  }
}

/** Returns hemisphere string based on latitude sign */
export function detectHemisphere(latitude: string): 'north' | 'south' | null {
  const lat = parseFloat(latitude);
  if (isNaN(lat)) return null;
  return lat < 0 ? 'south' : 'north';
}

/** Control mode is only selectable for PV-Battery-Genset topology */
export function isControlModeEnabled(topology: TopologyType | null): boolean {
  return topology === 4;
}

// ── Sub-state interfaces ────────────────────────────────────────────────────

export interface PVFormState {
  dcOutput: string;
  coupling: PVCoupling;
  acOutput: string;
  powerTempCoefficient: string;
  environmentalDerating: string;
  manufacturerToleranceDerating: string;
  efficiency: string;
  tilt: string;
  azimuth: string;
  albedo: string;
  monthlyClearness: string[];
  monthlyTemps: string[];
}

export interface BatteryFormState {
  numBatteries: string;
  nominalCapacity: string;
  nominalVoltage: string;
  efficiency: string;
  initialCharge: string;
  minCharge: string;
  chargeSetpoint: string;
  pvOutputSetpoint: string;
  rampStartTime: string;
  rampStopTime: string;
  dischargeHours: string[];
  dischargeCurrents: string[];
}

export interface GeneratorFormState {
  numGenerators: string;
  nominalCapacity: string;
  minLoading: string;
  fuelEfficiency: string;
  chargerEfficiency: string;
}

// ── Main form state ─────────────────────────────────────────────────────────

export interface HybridFormState {
  // Step 1: System
  topology: TopologyType | null;
  latitude: string;
  longitude: string;
  controlMode: ControlMode;

  // Step 2: Load
  summerLoads: string[];
  winterLoads: string[];
  summerSigma: string;
  winterSigma: string;
  loadPreset: string;

  // Step 3: Components (conditional on topology)
  pv: PVFormState;
  battery: BatteryFormState;
  generator: GeneratorFormState;

  // Quick Design carry
  /** The CYC-1 bank carried from Quick Design into Fine Tune; null when none applies. */
  cyclingSizing?: QuickDesignBatterySizing | null;
}

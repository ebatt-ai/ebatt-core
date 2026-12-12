/**
 * Hybrid Calculator — Input Converter (EBATT-101 Sprint 2)
 *
 * Converts HybridFormState (UI string fields) to SimulationInput (engine numeric fields).
 * Called after Zod validation has passed — assumes valid data.
 */

import type { HybridFormState } from './form-types';
import { getRequiredSections, detectHemisphere } from './form-types';
import type {
  SimulationInput,
  LoadModelParams,
  SolarParams,
  BatteryParams,
  GeneratorParams,
  TopologyType,
  Hemisphere,
} from './engine/types';

/**
 * Convert a HybridFormState (string fields from UI) to a SimulationInput
 * suitable for the CENTAUR simulation engine.
 *
 * @param form The form state with string values from HTML inputs
 * @param seed Optional PRNG seed for reproducibility (random if omitted)
 * @returns Typed SimulationInput for runSimulation()
 */
export function convertFormToSimulationInput(
  form: HybridFormState,
  seed?: number,
): SimulationInput {
  const topology = form.topology as TopologyType;
  const latitude = parseFloat(form.latitude);
  const sections = getRequiredSections(topology);

  const load = buildLoadParams(form, latitude);

  const input: SimulationInput = {
    system: {
      topology,
      controlMode: form.controlMode,
      latitude,
    },
    load,
    seed: seed ?? Math.floor(Math.random() * 2 ** 31),
  };

  if (sections.pv) {
    input.pv = buildPVParams(form);
  }

  if (sections.battery) {
    input.battery = buildBatteryParams(form);
  }

  if (sections.generator) {
    input.generator = buildGeneratorParams(form);
  }

  return input;
}

function buildLoadParams(form: HybridFormState, _latitude: number): LoadModelParams {
  const hemisphere = detectHemisphere(form.latitude) ?? 'north';

  return {
    summerLoad: form.summerLoads.map(parseFloat),
    winterLoad: form.winterLoads.map(parseFloat),
    summerSigma: parseFloat(form.summerSigma),
    winterSigma: parseFloat(form.winterSigma),
    hemisphere: hemisphere as Hemisphere,
  };
}

function buildPVParams(form: HybridFormState): SolarParams {
  const pv = form.pv;

  return {
    monthlyKtm: pv.monthlyClearness.map(parseFloat),
    ambientTemp: pv.monthlyTemps.map(parseFloat),
    kE: parseFloat(pv.environmentalDerating) / 100,
    kM: parseFloat(pv.manufacturerToleranceDerating) / 100,
    pStc: parseFloat(pv.dcOutput),
    pInv: parseFloat(pv.acOutput),
    gamma: parseFloat(pv.powerTempCoefficient) / 100,
    effPv: parseFloat(pv.efficiency) / 100,
    pvCoupling: pv.coupling,
    tilt: parseFloat(pv.tilt),
    azimuth: parseFloat(pv.azimuth),
    albedo: parseFloat(pv.albedo) / 100,
  };
}

function buildBatteryParams(form: HybridFormState): BatteryParams {
  const bat = form.battery;
  const ratedAh = parseFloat(bat.nominalCapacity);

  return {
    nBatt: parseInt(bat.numBatteries, 10),
    vDc: parseFloat(bat.nominalVoltage),
    currents: bat.dischargeCurrents.map(parseFloat),
    times: bat.dischargeHours.map(parseFloat),
    socMin: parseFloat(bat.minCharge) / 100,
    socCyc: parseFloat(bat.chargeSetpoint) / 100,
    soc0: parseFloat(bat.initialCharge) / 100,
    effConv: parseFloat(bat.efficiency) / 100,
    pSet: parseFloat(bat.pvOutputSetpoint),
    tSet: [parseFloat(bat.rampStartTime), parseFloat(bat.rampStopTime)],
    ...(ratedAh > 0 ? { ratedAh } : {}),
  };
}

function buildGeneratorParams(form: HybridFormState): GeneratorParams {
  const gen = form.generator;

  return {
    nGen: parseInt(gen.numGenerators, 10),
    pGen: parseFloat(gen.nominalCapacity),
    lMin: parseFloat(gen.minLoading) / 100,
    eFuel: parseFloat(gen.fuelEfficiency),
    chgEff: parseFloat(gen.chargerEfficiency) / 100,
    cFuel: 0, // Not exposed in form — default to 0
  };
}

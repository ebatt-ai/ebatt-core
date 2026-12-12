// SPDX-License-Identifier: AGPL-3.0-or-later AND BSD-3-Clause
// Portions derived from CENTAUR, Copyright (c) 2017 Julius Susanto,
// BSD 3-Clause (LICENSES/BSD-3-Clause-CENTAUR.txt).
import 'server-only';

/**
 * Chronological Simulation Engine — Orchestrator
 *
 * Integrates all Sprint 1-3 modules (PRNG, load model, KiBaM, Aguiar solar,
 * HDKR) into a unified 8760-step hourly simulation for 4 hybrid power system
 * topologies.
 *
 * Python source: chron_sim.py (Julius Susanto, 2018).
 */

import { mulberry32 } from './prng';
import { createLoads } from './load-model';
import { applyLoadWindow, splitAtInverter, addInverterOverload } from './load-shaping';
import { generatePVOutput, initBatteryState, computeSummary } from './sim-helpers';
import { computeReliabilityMetrics } from './reliability-metrics';
import { simulatePVBatt } from './sim-pv-batt';
import { simulatePVBattGen } from './sim-pv-batt-gen';
import { TopologyType } from './types';
import type {
  SimulationInput,
  SimulationOutput,
  SimulationSummary,
} from './types';
import type { PVGenerationResult, HourlyArrays, BatterySimState } from './sim-helpers';

const HOURS_PER_YEAR = 8760;

const TOPOLOGY_NAMES: Record<TopologyType, string> = {
  [TopologyType.GENERATOR_ONLY]: 'Generator only',
  [TopologyType.PV_GENERATOR]: 'Solar PV-Generator',
  [TopologyType.PV_BATTERY]: 'Solar PV-Battery',
  [TopologyType.PV_BATTERY_GENERATOR]: 'Solar PV-Battery-Generator',
};

// ── Topology Validators ────────────────────────────────────────────────────

function validateTopologyInputs(input: SimulationInput): void {
  const { topology } = input.system;

  if (topology === TopologyType.GENERATOR_ONLY && !input.generator) {
    throw new Error('Generator-Only topology requires generator params');
  }
  if (topology === TopologyType.PV_GENERATOR && (!input.pv || !input.generator)) {
    throw new Error('PV-Generator topology requires PV and generator params');
  }
  if (topology === TopologyType.PV_BATTERY && (!input.pv || !input.battery)) {
    throw new Error('PV-Battery topology requires PV and battery params');
  }
  if (topology === TopologyType.PV_BATTERY_GENERATOR && (!input.pv || !input.battery || !input.generator)) {
    throw new Error('PV-Battery-Generator topology requires PV, battery, and generator params');
  }
  // EBATT-685 A3: the continuous AC rating models one inverter-charger carrying all AC load,
  // which is the DC-coupled PV-Battery case. Any other combination is rejected.
  if (input.inverter && !(topology === TopologyType.PV_BATTERY && input.pv?.pvCoupling === 'DC')) {
    throw new Error(
      'Inverter continuous limit applies to PV-Battery topology (3) with DC-coupled PV only',
    );
  }
}

// ── Generator-Only Topology ────────────────────────────────────────────────

function simulateGenOnly(
  P_ld: number[],
  Pg_tot: number,
  Pg_min: number,
): HourlyArrays {
  const P_gen = new Array(HOURS_PER_YEAR);
  const P_uns = new Array(HOURS_PER_YEAR);
  const P_gen_exc = new Array(HOURS_PER_YEAR);

  for (let i = 0; i < HOURS_PER_YEAR; i++) {
    P_gen[i] = Math.min(P_ld[i], Pg_tot);
    P_uns[i] = Math.max(P_ld[i] - Pg_tot, 0);
    P_gen_exc[i] = Math.max(Pg_min - P_ld[i], 0);
  }

  return {
    P_ld,
    P_gen,
    P_uns,
    P_pv_exc: new Array(HOURS_PER_YEAR).fill(0),
    P_gen_exc,
    q: [],
  };
}

// ── PV-Generator Topology ──────────────────────────────────────────────────

function simulatePVGen(
  P_ld: number[],
  P_pv: number[],
  Pg_tot: number,
  Pg_min: number,
): HourlyArrays {
  const P_gen: number[] = new Array(HOURS_PER_YEAR);
  const P_uns: number[] = new Array(HOURS_PER_YEAR);
  const P_pv_exc: number[] = new Array(HOURS_PER_YEAR);
  const P_gen_exc: number[] = new Array(HOURS_PER_YEAR);

  for (let i = 0; i < HOURS_PER_YEAR; i++) {
    const pvOut = P_pv[i];

    if (pvOut + Pg_min > P_ld[i]) {
      // Low load conditions
      P_uns[i] = 0;

      if (pvOut > 0 && Pg_min < P_ld[i]) {
        // Partial PV curtailed
        P_pv_exc[i] = pvOut + Pg_min - P_ld[i];
        P_gen_exc[i] = 0;
        P_gen[i] = Pg_min;
      } else {
        P_gen_exc[i] = Pg_min - P_ld[i];
        P_gen[i] = P_ld[i];

        if (pvOut > 0 && Pg_min > P_ld[i]) {
          // All PV curtailed
          P_pv_exc[i] = pvOut;
        } else {
          P_pv_exc[i] = 0;
        }
      }
    } else {
      // Load above minimum generator loading
      P_pv_exc[i] = 0;
      P_gen_exc[i] = 0;

      if (Pg_tot + pvOut < P_ld[i]) {
        // Generator overloaded
        P_gen[i] = Pg_tot;
        P_uns[i] = P_ld[i] - Pg_tot - pvOut;
      } else {
        // Normal operation
        P_gen[i] = P_ld[i] - pvOut;
        P_uns[i] = 0;
      }
    }
  }

  return { P_ld, P_gen, P_uns, P_pv_exc, P_gen_exc, q: [] };
}

// ── Main Orchestrator ──────────────────────────────────────────────────────

/**
 * Run a chronological hybrid power system simulation.
 *
 * @param input Simulation configuration with system, load, PV, battery, generator params
 * @returns SimulationOutput with hourly arrays and summary statistics
 */
export function runSimulation(input: SimulationInput): SimulationOutput {
  validateTopologyInputs(input);

  const { topology } = input.system;
  const rng = mulberry32(input.seed);

  // Generate hourly load (kW → W), with the optional daily window (EBATT-685)
  const loadKw = createLoads(applyLoadWindow(input.load), rng);
  const P_ld = loadKw.map((v) => v * 1000);
  const { served, overload } = splitAtInverter(P_ld, input.inverter);

  // Generate PV if needed
  let pvResult: PVGenerationResult | undefined;
  if (input.pv) {
    pvResult = generatePVOutput(input.pv, input.system.latitude, rng);
  }

  // Initialize battery if needed
  let battState: BatterySimState | undefined;
  if (input.battery) {
    battState = initBatteryState(input.battery);
  }

  // Compute generator capacities if needed
  let Pg_tot = 0;
  let Pg_min = 0;
  if (input.generator) {
    Pg_tot = input.generator.nGen * input.generator.pGen * 1000;
    Pg_min = input.generator.nGen * input.generator.lMin * input.generator.pGen * 1000;
  }

  // Route to topology handler
  let hourly: HourlyArrays;

  switch (topology) {
    case TopologyType.GENERATOR_ONLY:
      hourly = simulateGenOnly(P_ld, Pg_tot, Pg_min);
      break;

    case TopologyType.PV_GENERATOR:
      hourly = simulatePVGen(P_ld, pvResult!.P_pv, Pg_tot, Pg_min);
      break;

    case TopologyType.PV_BATTERY:
      hourly = simulatePVBatt({
        P_ld: served,
        P_pv: pvResult!.P_pv,
        pvCoupling: input.pv!.pvCoupling,
        vDc: input.battery!.vDc,
        effConv: input.battery!.effConv,
        socMin: input.battery!.socMin * 100,
        battState: battState!,
      });
      break;

    case TopologyType.PV_BATTERY_GENERATOR:
      hourly = simulatePVBattGen({
        P_ld: served,
        P_pv: pvResult!.P_pv,
        pvCoupling: input.pv!.pvCoupling,
        vDc: input.battery!.vDc,
        effConv: input.battery!.effConv,
        socMin: input.battery!.socMin * 100,
        battState: battState!,
        Pg_tot,
        Pg_min,
        chgEff: input.generator!.chgEff,
        controlMode: input.system.controlMode,
        pSet: input.battery!.pSet,
        tSet: input.battery!.tSet,
        socCyc: input.battery!.socCyc * 100,
      });
      break;

    default:
      throw new Error(`Unsupported topology: ${topology}`);
  }

  // Restore the full demand and book the above-rating load as unsupplied (EBATT-685 A3)
  hourly = addInverterOverload(hourly, P_ld, overload);

  // Compute summary
  const summaryRaw = computeSummary(hourly, pvResult, input.generator);

  const summary: SimulationSummary = {
    totalEnergyDemand: summaryRaw.totalEnergyDemand,
    energyUnsupplied: summaryRaw.energyUnsupplied,
    unsuppliedPercent: summaryRaw.unsuppliedPercent,
    pvOutput: summaryRaw.pvSummary,
    generatorOutput: summaryRaw.generatorSummary,
    ...computeReliabilityMetrics(hourly),
  };

  // Assemble output
  const output: SimulationOutput = {
    topology: { id: topology, name: TOPOLOGY_NAMES[topology] },
    hourlyLoad: P_ld,
    summary,
  };

  if (pvResult) {
    output.hourlyG0 = pvResult.G0;
    output.hourlyPV = pvResult.P_pv;
  }

  if (hourly.q.length > 0) {
    output.hourlySoC = hourly.q;
  }

  if (input.generator) {
    output.hourlyGenerator = hourly.P_gen;
    output.hourlyExcessGen = hourly.P_gen_exc;
  }

  output.hourlyUnsupplied = hourly.P_uns;
  output.hourlyExcessPV = hourly.P_pv_exc;

  return output;
}

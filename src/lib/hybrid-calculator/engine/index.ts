/**
 * Hybrid Energy Calculator Engine — Public API
 *
 * Re-exports all public functions and types from the CENTAUR simulation engine.
 */

// Orchestrator
export { runSimulation } from './chron-sim';

// Load model
export { createLoads } from './load-model';

// Battery (KiBaM)
export { capacityStep, estimateConstants } from './kinetic-battery';

// Solar
export { aguiarHourlyG0 } from './synth-solar';
export { incidentHDKR } from './hdkr';

// PRNG
export { mulberry32, gaussianRandom } from './prng';

// Helpers
export {
  generatePVOutput,
  initBatteryState,
  computeSummary,
  updateBatteryState,
} from './sim-helpers';

// Types
export * from './types';
export type {
  PVGenerationResult,
  BatterySimState,
  HourlyArrays,
} from './sim-helpers';
export type { PVBattParams } from './sim-pv-batt';
export type { PVBattGenParams } from './sim-pv-batt-gen';

/**
 * Hybrid Calculator — Data Layer (EBATT-101)
 *
 * Re-exports persistence types, queries, schemas, and storage.
 * Engine exports remain at engine/index.ts.
 */

// Types
export type {
  HybridSimulationRow,
  HybridSimulation,
  SimulationListItem,
  CreateSimulationParams,
  SimulationStatus,
} from './types';
export { TERMINAL_STATUSES } from './types';

// Queries
export {
  createSimulation,
  getSimulation,
  listSimulations,
  markSimulationRunning,
  updateSimulationResult,
  failSimulation,
  deleteSimulation,
} from './queries';

// Schemas
export { createSimulationSchema, simulationQuerySchema } from './schemas';
export type { CreateSimulationBody } from './schemas';

// Storage
export {
  storeSimulationOutput,
  retrieveSimulationOutput,
  deleteSimulationOutput,
} from './storage';

// Input converter
export { convertFormToSimulationInput } from './input-converter';

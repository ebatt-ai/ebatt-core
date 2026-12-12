/**
 * Mechanical optimization module — barrel export.
 *
 * Public API for cabinet-level packing, room compliance,
 * D1 cabinet selection, and charger fill-first allocation.
 */

// Profile generator (EBATT-055 Sprint 1)
export {
  generateProfilesForCabinet,
  generateChargerAwareProfiles,
  applyClearanceMultipliers,
  CLEARANCE_PROFILES,
} from "./profiles";

// Room compliance handshake (EBATT-055 Sprint 2)
export {
  validateProfileAgainstRoom,
  validateLayoutsAgainstRoom,
  getCabinetId,
  regenerateProfileWithCabinet,
} from "./room-handshake";

// D1 cabinet ranking (EBATT-055 Sprint 3)
export { rankCabinets } from "./cabinet-selector";
export type { CabinetScore } from "./cabinet-selector";

// Charger fill-first system allocator (EBATT-056 follow-up, EBATT-058 Sprint 3 N-charger)
export { computeChargerFillFirst } from "./charger-fill-first";
export type {
  ChargerFillFirstInput,
  ChargerFillFirstResult,
  CabinetManifestEntry,
  CabinetRole,
} from "./charger-fill-first";

// Types
export type {
  ProfileMode,
  ClearanceProfile,
  MechanicalOptimizationInput,
  MechanicalProfile,
  MechanicalOptimizationResult,
} from "./types";

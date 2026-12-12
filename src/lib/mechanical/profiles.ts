/**
 * Mechanical profile generator — produces Tight/Optimal/Generous packing
 * profiles for a given cabinet + battery combination.
 *
 * Pure calculation, no D1 or async dependencies.
 */
import {
  DEFAULT_CLEARANCES,
  type CabinetTemplate,
} from "@/lib/3d/cabinet-templates";
import { computeLayout } from "@/lib/3d/layout-calculator";
import { computeChargerFillFirst } from "./charger-fill-first";

import type {
  ClearanceProfile,
  MechanicalProfile,
  ProfileMode,
} from "./types";

/** Predefined clearance multiplier profiles. */
export const CLEARANCE_PROFILES: Record<ProfileMode, ClearanceProfile> = {
  tight: {
    sideMultiplier: 1.0,
    rearMultiplier: 1.0,
    aboveTerminalsMultiplier: 1.0,
    betweenBlocksMultiplier: 1.0,
  },
  optimal: {
    sideMultiplier: 1.25,
    rearMultiplier: 1.25,
    aboveTerminalsMultiplier: 1.25,
    betweenBlocksMultiplier: 1.25,
  },
  generous: {
    sideMultiplier: 1.5,
    rearMultiplier: 1.5,
    aboveTerminalsMultiplier: 1.5,
    betweenBlocksMultiplier: 1.5,
  },
};

/**
 * Applies clearance multipliers to base clearances.
 * shelf_thickness is a physical constant and is NEVER multiplied.
 */
export function applyClearanceMultipliers(
  base: typeof DEFAULT_CLEARANCES,
  profile: ClearanceProfile,
): typeof DEFAULT_CLEARANCES {
  return {
    rear: Math.round(base.rear * profile.rearMultiplier),
    side: Math.round(base.side * profile.sideMultiplier),
    above_terminals: Math.round(
      base.above_terminals * profile.aboveTerminalsMultiplier,
    ),
    between_blocks: Math.round(
      base.between_blocks * profile.betweenBlocksMultiplier,
    ),
    shelf_thickness: base.shelf_thickness,
    between_cabinets: Math.round(
      base.between_cabinets * profile.betweenBlocksMultiplier,
    ),
  };
}

/**
 * Generates 3 MechanicalProfile objects (tight/optimal/generous) for a
 * cabinet+battery combination using computeLayout().
 */
export function generateProfilesForCabinet(
  cabinet: CabinetTemplate,
  battery: { width: number; height: number; depth: number; name?: string },
  totalBatteryCount: number,
): MechanicalProfile[] {
  const modes: ProfileMode[] = ["tight", "optimal", "generous"];

  return modes.map((mode) => {
    const profile = CLEARANCE_PROFILES[mode];
    const clearances = applyClearanceMultipliers(DEFAULT_CLEARANCES, profile);
    const layoutResult = computeLayout({
      cabinet,
      battery,
      clearances,
      totalBatteryCount,
    });

    return {
      mode,
      cabinet,
      cabinetsRequired: layoutResult.cabinetsRequired,
      blocksPerCabinet: layoutResult.blocksPerCabinet,
      clearances,
      cabinetFootprintMeters: {
        width: cabinet.width / 1000,
        depth: cabinet.depth / 1000,
        height: cabinet.height / 1000,
      },
      layoutResult,
      roomCompliant: false,
      roomWarnings: [],
      roomLayoutCandidate: null,
      sceneData: null,
      fallbackAttempts: 0,
      failedCabinets: [],
    };
  });
}

/**
 * Generates 3 MechanicalProfile objects with charger-aware allocation.
 * Uses computeChargerFillFirst() instead of computeLayout() to produce
 * system-level profiles with charger + battery cabinet split.
 */
export function generateChargerAwareProfiles(
  chargerCabinet: CabinetTemplate,
  batteryCabinet: CabinetTemplate,
  battery: { width: number; height: number; depth: number; name?: string; weight_kg?: number },
  totalBatteryCount: number,
  electronicsHeightMm: number,
  chargerCount: number = 1,
): MechanicalProfile[] {
  const modes: ProfileMode[] = ["tight", "optimal", "generous"];

  return modes.map((mode) => {
    const profile = CLEARANCE_PROFILES[mode];
    const clearances = applyClearanceMultipliers(DEFAULT_CLEARANCES, profile);
    const result = computeChargerFillFirst({
      chargerCabinet,
      batteryCabinet,
      battery,
      totalBatteryCount,
      electronicsHeightMm,
      chargerCount,
      clearances,
    });

    // Use first charger layout as representative for profile metadata
    const representativeLayout = result.chargerLayouts[0] ?? computeLayout({
      cabinet: chargerCabinet,
      battery,
      clearances,
      totalBatteryCount,
    });

    return {
      mode,
      cabinet: chargerCabinet,
      cabinetsRequired: result.totalCabinets,
      blocksPerCabinet: representativeLayout.blocksPerCabinet,
      clearances,
      cabinetFootprintMeters: {
        width: chargerCabinet.width / 1000,
        depth: chargerCabinet.depth / 1000,
        height: chargerCabinet.height / 1000,
      },
      layoutResult: representativeLayout,
      roomCompliant: false,
      roomWarnings: [],
      roomLayoutCandidate: null,
      sceneData: null,
      fallbackAttempts: 0,
      failedCabinets: [],
    };
  });
}

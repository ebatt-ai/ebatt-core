/**
 * Room compliance handshake — validates mechanical profiles against
 * the room spatial engine (IEEE 484 / NEC 480 clearances).
 *
 * Two modes:
 * - Strict: flag non-compliance with violation details, no retry
 * - Auto-Resolve: automatically try alternative cabinets on failure
 *
 * Pure calculation, no D1 or async dependencies.
 */
import type { CabinetTemplate } from "@/lib/3d/cabinet-templates";
import { computeLayout } from "@/lib/3d/layout-calculator";
import { bridgeCandidateToScene } from "@/lib/3d/spatial-bridge";
import { optimizeLayout } from "@/lib/spatial/layout-optimizer";

import {
  CLEARANCE_PROFILES,
  applyClearanceMultipliers,
} from "./profiles";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import type {
  MechanicalOptimizationInput,
  MechanicalProfile,
  ProfileMode,
} from "./types";

/** Default max fallback attempts when auto-resolving. */
const DEFAULT_MAX_FALLBACK_ATTEMPTS = 3;

/**
 * Extracts a string identifier from a CabinetTemplate.
 */
export function getCabinetId(cabinet: CabinetTemplate): string {
  return cabinet.name;
}

/**
 * Regenerates a single mechanical profile for a different cabinet.
 * Reuses Sprint 1's clearance multiplier logic + computeLayout.
 */
export function regenerateProfileWithCabinet(
  mode: ProfileMode,
  cabinet: CabinetTemplate,
  battery: { width: number; height: number; depth: number; name?: string },
  totalBatteryCount: number,
): MechanicalProfile {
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
}

/**
 * Validates a single profile against the room spatial engine.
 * Mutates the profile in place with room compliance results.
 */
export function validateProfileAgainstRoom(
  profile: MechanicalProfile,
  input: MechanicalOptimizationInput,
): void {
  const result = optimizeLayout({
    room: {
      length: input.room.length,
      width: input.room.width,
      height: input.room.height,
      obstacles: input.room.obstacles,
    },
    batteryWidth: profile.cabinetFootprintMeters.width,
    batteryDepth: profile.cabinetFootprintMeters.depth,
    batteryHeight: profile.cabinetFootprintMeters.height,
    batteryCount: profile.cabinetsRequired,
    systemVoltage: input.systemVoltage,
  });

  const best = result.bestCandidate;

  if (!best) {
    profile.roomCompliant = false;
    profile.roomWarnings = ["No layout candidate generated — room too small or obstructed"];
    profile.roomLayoutCandidate = null;
    profile.sceneData = null;
    return;
  }

  if (best.isValid) {
    profile.roomCompliant = true;
    profile.roomWarnings = [];
    profile.roomLayoutCandidate = best;
    profile.sceneData = bridgeCandidateToScene(
      best,
      { length: input.room.length, width: input.room.width, height: input.room.height },
      input.battery,
      input.totalBatteryCount,
      result.roomAnalysis,
      profile.cabinet,
      profile.clearances,
    );
  } else {
    profile.roomCompliant = false;
    profile.roomWarnings = best.violations.map(
      (v) => `${v.type}: ${v.suggestion} (rack ${v.placementIndex})`,
    );
    profile.roomLayoutCandidate = best;
    profile.sceneData = null;
  }
}

/**
 * Orchestrates room validation across all profiles.
 * In auto_resolve mode, tries alternative cabinets when a profile fails.
 */
export function validateLayoutsAgainstRoom(
  profiles: MechanicalProfile[],
  input: MechanicalOptimizationInput,
  candidateCabinets: CabinetTemplate[],
): void {
  const mode = input.validationMode ?? "strict";
  const maxAttempts = input.maxFallbackAttempts ?? DEFAULT_MAX_FALLBACK_ATTEMPTS;

  for (let i = 0; i < profiles.length; i++) {
    validateProfileAgainstRoom(profiles[i], input);

    if (profiles[i].roomCompliant || mode === "strict") {
      continue;
    }

    // Auto-resolve: try alternative cabinets
    if (candidateCabinets.length === 0) {
      continue;
    }

    const triedIds = new Set<string>();
    triedIds.add(getCabinetId(profiles[i].cabinet));

    let attempts = 0;
    for (const candidate of candidateCabinets) {
      if (attempts >= maxAttempts) break;

      const candidateId = getCabinetId(candidate);
      if (triedIds.has(candidateId)) continue;
      triedIds.add(candidateId);

      attempts++;
      const replacement = regenerateProfileWithCabinet(
        profiles[i].mode,
        candidate,
        input.battery,
        input.totalBatteryCount,
      );

      validateProfileAgainstRoom(replacement, input);

      if (replacement.roomCompliant) {
        // Swap in the successful replacement, preserve attempt history
        replacement.fallbackAttempts = attempts;
        replacement.failedCabinets = [...profiles[i].failedCabinets, getCabinetId(profiles[i].cabinet)];
        profiles[i] = replacement;
        break;
      } else {
        // Track failure
        profiles[i].failedCabinets.push(candidateId);
        profiles[i].fallbackAttempts = attempts;
      }
    }
  }
}

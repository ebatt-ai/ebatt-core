/**
 * Charger cabinet fill-first system allocator.
 *
 * Implements the production spreadsheet's two-pass allocation logic:
 * 1. Compute charger cabinet capacity (reduced height for electronics)
 * 2. Fill N charger cabinets first (n+1 redundancy support)
 * 3. Overflow remaining batteries to dedicated battery cabinets
 *
 * This is a system-level orchestration function that calls computeLayout()
 * per cabinet type. It does NOT live inside computeLayout()
 * (per EBATT-056 Appendix A review: computeLayout is a single-cabinet
 * packing primitive; fill-first is a system planning rule).
 *
 * Pure calculation, no async, no D1 queries.
 */
import { computeLayout, type LayoutInput, type LayoutResult } from "@/lib/3d/layout-calculator";
import type { CabinetTemplate } from "@/lib/3d/cabinet-templates";

/** Cabinet role in the system. */
export type CabinetRole = "charger" | "battery";

/** Single entry in the cabinet manifest. */
export interface CabinetManifestEntry {
  /** Role of this cabinet in the system. */
  role: CabinetRole;
  /** Layout result for this cabinet. */
  layoutResult: LayoutResult;
  /** Number of batteries allocated to this cabinet. */
  batteryCount: number;
}

/** Input for the charger fill-first system allocator. */
export interface ChargerFillFirstInput {
  /** Charger cabinet (contains power electronics + batteries). */
  chargerCabinet: CabinetTemplate;
  /** Battery-only cabinet (dedicated to batteries, no electronics). */
  batteryCabinet: CabinetTemplate;
  /** Battery cell/block dimensions in mm. */
  battery: { width: number; height: number; depth: number; name?: string; weight_kg?: number };
  /** Total battery count required from IEEE 485 sizing. */
  totalBatteryCount: number;
  /** Height in mm reserved for power electronics in charger cabinet. */
  electronicsHeightMm: number;
  /** Height in mm reserved for plinth/base (both cabinet types). Default: 0. */
  plinthHeightMm?: number;
  /** Height in mm reserved for top ventilation (both cabinet types). Default: 0. */
  topVentHeightMm?: number;
  /** Clearance overrides (applied to both cabinet types). */
  clearances?: LayoutInput["clearances"];
  /** Number of charger cabinets for n+1 redundancy. Default: 1. */
  chargerCount?: number;
}

/** Result from the charger fill-first system allocator. */
export interface ChargerFillFirstResult {
  /** Layout results for charger cabinets (one per charger). */
  chargerLayouts: LayoutResult[];
  /** Layout result for battery-only cabinets (null if chargers hold all batteries). */
  batteryLayout: LayoutResult | null;
  /** Batteries allocated across all charger cabinets. */
  batteriesInChargers: number;
  /** Batteries allocated to battery-only cabinets (overflow). */
  batteriesInBatteryCabinets: number;
  /** Number of charger cabinets in the system. */
  chargerCount: number;
  /** Number of battery-only cabinets required for overflow. 0 if chargers hold all. */
  additionalBatteryCabinets: number;
  /** Total cabinets in the system (N charger + M battery). */
  totalCabinets: number;
  /** True if all batteries fit in the charger cabinets alone. */
  allFitInChargers: boolean;
  /** Per-cabinet manifest with role, layout, and battery count. */
  cabinetManifest: CabinetManifestEntry[];
}

/**
 * Allocates batteries across N charger cabinets and battery-only cabinets
 * using the production spreadsheet's fill-first strategy.
 *
 * Algorithm:
 * 1. Compute single charger cabinet capacity (with electronics height subtracted)
 * 2. Fill batteries across N charger cabinets sequentially
 * 3. If remaining > 0, compute battery cabinet capacity (no electronics)
 * 4. Distribute overflow across battery-only cabinets
 *
 * @example
 * ```typescript
 * const result = computeChargerFillFirst({
 *   chargerCabinet: { name: "Standard", width: 800, height: 2100, depth: 800, wall_thickness: 3 },
 *   batteryCabinet: { name: "Standard", width: 800, height: 2100, depth: 800, wall_thickness: 3 },
 *   battery: { width: 225, height: 365, depth: 181 },
 *   totalBatteryCount: 24,
 *   electronicsHeightMm: 134,
 *   plinthHeightMm: 100,
 *   topVentHeightMm: 55,
 *   chargerCount: 2,
 * });
 * // result.batteriesInChargers = 24 (all fit in 2 chargers)
 * // result.additionalBatteryCabinets = 0
 * // result.totalCabinets = 2
 * ```
 */
export function computeChargerFillFirst(
  input: ChargerFillFirstInput,
): ChargerFillFirstResult {
  const {
    chargerCabinet,
    batteryCabinet,
    battery,
    totalBatteryCount,
    electronicsHeightMm,
    plinthHeightMm,
    topVentHeightMm,
    clearances,
  } = input;
  const chargerCount = input.chargerCount ?? 1;

  // Step 1: Compute capacity of one charger cabinet
  const singleChargerLayout = computeLayout({
    cabinet: chargerCabinet,
    battery,
    clearances,
    totalBatteryCount,
    electronicsHeightMm,
    plinthHeightMm,
    topVentHeightMm,
  });
  // Use blocksPerCabinet (includes compartments × shelves × blocks/shelf)
  // NOT max_blocks_per_compartment (which is per-compartment only)
  const chargerCapacityPerCab = singleChargerLayout.blocksPerCabinet;

  // Step 2: Fill batteries across N charger cabinets
  const chargerLayouts: LayoutResult[] = [];
  const manifest: CabinetManifestEntry[] = [];
  let remaining = totalBatteryCount;

  for (let i = 0; i < chargerCount; i++) {
    const allocate = Math.min(remaining, chargerCapacityPerCab);
    const layout = computeLayout({
      cabinet: chargerCabinet,
      battery,
      clearances,
      totalBatteryCount: allocate,
      electronicsHeightMm,
      plinthHeightMm,
      topVentHeightMm,
    });
    chargerLayouts.push(layout);
    manifest.push({ role: "charger", layoutResult: layout, batteryCount: allocate });
    remaining -= allocate;
  }

  // Step 3: Overflow to battery-only cabinets
  let batteryLayout: LayoutResult | null = null;
  let additionalBatteryCabinets = 0;

  if (remaining > 0) {
    batteryLayout = computeLayout({
      cabinet: batteryCabinet,
      battery,
      clearances,
      totalBatteryCount: remaining,
      plinthHeightMm,
      topVentHeightMm,
      // NO electronicsHeightMm — battery-only cabinets
    });

    additionalBatteryCabinets = batteryLayout.cabinetsRequired;

    // Add battery cabinets to manifest
    const batPerCab = batteryLayout.blocksPerCabinet;
    let batRemaining = remaining;
    for (let i = 0; i < additionalBatteryCabinets; i++) {
      const count = Math.min(batRemaining, batPerCab);
      manifest.push({ role: "battery", layoutResult: batteryLayout, batteryCount: count });
      batRemaining -= count;
    }
  }

  const totalCabinets = chargerCount + additionalBatteryCabinets;
  const batteriesInChargers = totalBatteryCount - remaining;

  return {
    chargerLayouts,
    batteryLayout,
    batteriesInChargers,
    batteriesInBatteryCabinets: remaining > 0 ? remaining : 0,
    chargerCount,
    additionalBatteryCabinets,
    totalCabinets,
    allFitInChargers: remaining <= 0,
    cabinetManifest: manifest,
  };
}

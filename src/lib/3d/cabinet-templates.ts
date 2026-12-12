/**
 * Cabinet template library — predefined cabinet sizes for 3D rendering.
 * Auto-selects the smallest template that fits the given battery dimensions.
 * All dimensions in millimeters.
 */
import type { CabinetRow, CabinetDoorConfig } from "@/lib/cabinets/types";

export interface CabinetTemplate {
  name: string;
  type: "wall_mount" | "floor_standing";
  /** Cabinet outer width in mm. */
  width: number;
  /** Cabinet outer height in mm. */
  height: number;
  /** Cabinet outer depth in mm. */
  depth: number;
  /** Wall thickness in mm. */
  wall_thickness: number;
  // EBATT-058 additions (optional with defaults to avoid breaking existing fixtures)
  /** Number of compartments (default 1). */
  compartments?: number;
  /** Divider thickness between compartments in mm (default 0). */
  dividerThicknessMm?: number;
  /** Weight capacity per shelf in kg (undefined = no weight constraint). */
  weightCapacityPerShelfKg?: number;
  /** Max total load capacity in kg (undefined = no total weight constraint). */
  maxTotalLoadKg?: number;
  /** Cabinet-intrinsic plinth height in mm. */
  plinthHeightMm?: number;
  /** Cabinet-intrinsic top ventilation height in mm. */
  topVentHeightMm?: number;
  /** EBATT-313: catalog door configuration; absent on built-in templates. */
  doorConfig?: CabinetDoorConfig;
  /** Charger electronics height in mm. */
  electronicsHeightMm?: number;
}

/** Default clearances used when user hasn't specified custom values (mm). */
export const DEFAULT_CLEARANCES = {
  rear: 25,
  side: 25,
  above_terminals: 180,
  between_blocks: 10,
  shelf_thickness: 10,
  between_cabinets: 10,
};

const TEMPLATES: CabinetTemplate[] = [
  {
    name: "Wall Mount Small",
    type: "wall_mount",
    width: 600,
    height: 600,
    depth: 400,
    wall_thickness: 3,
  },
  {
    name: "Floor Standing Medium",
    type: "floor_standing",
    width: 800,
    height: 2000,
    depth: 600,
    wall_thickness: 3,
  },
  {
    name: "Floor Standing Large",
    type: "floor_standing",
    width: 1000,
    height: 2200,
    depth: 800,
    wall_thickness: 3,
  },
];

/**
 * Selects the smallest cabinet template that can fit at least 1 battery.
 * Returns the largest template if none fit perfectly.
 */
export function selectCabinetTemplate(
  batteryWidth: number,
  batteryHeight: number,
  batteryDepth: number,
): CabinetTemplate {
  const clearances = DEFAULT_CLEARANCES;

  for (const template of TEMPLATES) {
    const wt = template.wall_thickness;
    const innerWidth = template.width - 2 * wt;
    const innerDepth = template.depth - wt;
    const innerHeight = template.height - 2 * wt;

    const fitsWidth = innerWidth >= batteryWidth + 2 * clearances.side;
    const fitsDepth = innerDepth >= batteryDepth + clearances.rear;
    const fitsHeight =
      innerHeight >=
      batteryHeight + clearances.above_terminals + clearances.shelf_thickness;

    if (fitsWidth && fitsDepth && fitsHeight) {
      return template;
    }
  }

  return TEMPLATES[TEMPLATES.length - 1];
}

/**
 * Converts a D1 CabinetRow to a CabinetTemplate for use in layout calculation.
 */
export function cabinetRowToTemplate(row: CabinetRow): CabinetTemplate {
  return {
    name: row.name,
    type: row.mounting_type === "wall_mount" ? "wall_mount" : "floor_standing",
    width: row.width_mm,
    height: row.height_mm,
    depth: row.depth_mm,
    wall_thickness: row.wall_thickness_mm,
    compartments: row.compartments,
    dividerThicknessMm: row.divider_thickness_mm,
    weightCapacityPerShelfKg: row.weight_capacity_per_shelf_kg ?? undefined,
    maxTotalLoadKg: row.max_total_load_kg ?? undefined,
    plinthHeightMm: row.plinth_height_mm,
    topVentHeightMm: row.top_vent_height_mm,
    doorConfig: row.door_config,
    electronicsHeightMm: row.electronics_height_mm,
  };
}

/** Whole blocks across × whole blocks deep on one shelf, `gap` between neighbours; 0 on an axis
 *  for a non-positive block size. EBATT-606: shared by computeMaxBatteries and the in-cabinet fit. */
export function blocksPerShelf(
  availableWidth: number,
  availableDepth: number,
  battery: { width: number; depth: number },
  gap: number,
): { across: number; deep: number } {
  const fit = (available: number, size: number): number =>
    size > 0 ? Math.max(0, Math.floor((available + gap) / (size + gap))) : 0;
  return { across: fit(availableWidth, battery.width), deep: fit(availableDepth, battery.depth) };
}

/** Tier pitch: battery height + terminal clearance + shelf plate (EBATT-056; EBATT-606 rule 3). */
export function tierPitch(batteryHeight: number, clearances: typeof DEFAULT_CLEARANCES): number {
  return batteryHeight + clearances.above_terminals + clearances.shelf_thickness;
}

/**
 * Computes the maximum number of batteries that fit in a single cabinet.
 * EBATT-056: uses inner dims, inter-block gaps, floor-only shelf formula.
 * Uses innerHeight (not availableHeight) — no plinth/vent/electronics
 * because this is a theoretical max for cabinet ranking (spec §5.2).
 */
export function computeMaxBatteries(
  cabinet: CabinetTemplate,
  battery: { width: number; height: number; depth: number },
  clearances: typeof DEFAULT_CLEARANCES = DEFAULT_CLEARANCES,
): number {
  const wt = cabinet.wall_thickness;
  const innerWidth = cabinet.width - 2 * wt;
  const innerDepth = cabinet.depth - wt;
  const innerHeight = cabinet.height - 2 * wt;

  const compartments = cabinet.compartments ?? 1;
  const dividerThickness = cabinet.dividerThicknessMm ?? 0;

  // Per-compartment width accounts for dividers
  const perCompartmentWidth =
    compartments > 1
      ? (innerWidth - (compartments - 1) * dividerThickness) / compartments
      : innerWidth;

  const availableWidth = Math.max(
    0,
    perCompartmentWidth - 2 * clearances.side,
  );
  const availableDepth = Math.max(0, innerDepth - clearances.rear);

  const gap = Math.max(0, clearances.between_blocks);
  const { across, deep } = blocksPerShelf(availableWidth, availableDepth, battery, gap);
  const blocksPerShelfCount = across * deep;

  const tierHeight = tierPitch(battery.height, clearances);
  const maxShelves =
    tierHeight > 0
      ? Math.max(0, Math.floor(innerHeight / tierHeight))
      : 0;

  return blocksPerShelfCount * maxShelves * compartments;
}

export { TEMPLATES as CABINET_TEMPLATES };

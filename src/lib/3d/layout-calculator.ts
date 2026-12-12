/**
 * Layout calculator — computes the BatterySystemData layout fields
 * from cabinet + battery + clearance inputs. Pure math, no side effects.
 *
 * EBATT-056: Uses inner dimensions (wall_thickness subtracted from outer),
 * inter-block clearance gaps (N-1 formula), floor-only shelf count, and
 * optional height reservations (plinth, top vent, electronics).
 * processBatterySystemData() computes derived rendering fields.
 */
import { type BatterySystemData } from "./battery-system-schema";
import { type CabinetTemplate, DEFAULT_CLEARANCES } from "./cabinet-templates";

export interface LayoutInput {
  cabinet: CabinetTemplate;
  battery: {
    width: number;
    height: number;
    depth: number;
    name?: string;
    weight_kg?: number;
  };
  clearances?: Partial<typeof DEFAULT_CLEARANCES>;
  totalBatteryCount: number;
  /** Height reserved for plinth at cabinet base (mm). */
  plinthHeightMm?: number;
  /** Height reserved for top ventilation (mm). */
  topVentHeightMm?: number;
  /** Height reserved for charger/electronics (mm). */
  electronicsHeightMm?: number;
}

export interface LayoutResult {
  /** Full BatterySystemData in mm (before processing/meter conversion). */
  systemData: BatterySystemData;
  /** How many cabinets are needed to hold totalBatteryCount batteries. */
  cabinetsRequired: number;
  /** How many batteries fit in a single cabinet. */
  blocksPerCabinet: number;
  /** Layout version — 2 indicates EBATT-056 corrected formulas. */
  layoutVersion: 2;
  /** True when electronicsHeightMm > 0 was provided. */
  isChargerCabinet: boolean;
}

/**
 * Computes the layout for a single cabinet holding batteries.
 * EBATT-056: uses inner dimensions (wall_thickness subtracted), inter-block
 * clearance gaps, floor-only shelf formula, and height reservations.
 * Returns BatterySystemData compatible with processBatterySystemData().
 */
export function computeLayout(input: LayoutInput): LayoutResult {
  const { cabinet, battery, totalBatteryCount } = input;
  const clearances = { ...DEFAULT_CLEARANCES, ...input.clearances };
  const wt = cabinet.wall_thickness;

  // Inner dimensions — subtract wall thickness from outer dims
  const innerWidth = cabinet.width - 2 * wt;
  const innerDepth = cabinet.depth - wt; // rear wall only
  const innerHeight = cabinet.height - 2 * wt;

  // EBATT-058: compartment parameters
  const compartments = cabinet.compartments ?? 1;
  const dividerThickness = cabinet.dividerThicknessMm ?? 0;

  // Per-compartment width accounts for dividers between compartments
  const perCompartmentWidth =
    compartments > 1
      ? (innerWidth - (compartments - 1) * dividerThickness) / compartments
      : innerWidth;

  // Available space after clearances (per compartment)
  const availableWidth = Math.max(
    0,
    perCompartmentWidth - 2 * clearances.side,
  );
  const availableDepth = Math.max(0, innerDepth - clearances.rear);

  // Usable height: LayoutInput overrides take precedence over cabinet-intrinsic values
  const plinth = input.plinthHeightMm ?? cabinet.plinthHeightMm ?? 0;
  const topVent = input.topVentHeightMm ?? cabinet.topVentHeightMm ?? 0;
  const electronics =
    input.electronicsHeightMm ?? cabinet.electronicsHeightMm ?? 0;
  const availableHeight = Math.max(
    0,
    innerHeight - plinth - topVent - electronics,
  );

  // Inter-block clearance: N blocks occupy N*w + (N-1)*gap
  // Rearranged: N = floor((available + gap) / (block + gap))
  const gap = Math.max(0, clearances.between_blocks);

  const maxBlocksWidth =
    battery.width > 0
      ? Math.max(
          0,
          Math.floor((availableWidth + gap) / (battery.width + gap)),
        )
      : 0;

  const maxBlocksDepth =
    battery.depth > 0
      ? Math.max(
          0,
          Math.floor((availableDepth + gap) / (battery.depth + gap)),
        )
      : 0;

  let maxBlocksPerShelf = maxBlocksWidth * maxBlocksDepth;

  // EBATT-058: Weight constraint — cap blocks per shelf if both values known
  const batteryWeightKg = battery.weight_kg;
  const shelfWeightCapKg = cabinet.weightCapacityPerShelfKg;
  if (
    batteryWeightKg &&
    batteryWeightKg > 0 &&
    shelfWeightCapKg &&
    shelfWeightCapKg > 0
  ) {
    const weightLimitedBlocks = Math.floor(shelfWeightCapKg / batteryWeightKg);
    maxBlocksPerShelf = Math.min(maxBlocksPerShelf, weightLimitedBlocks);
  }

  // Tier height = battery + terminal clearance + shelf plate
  const tierHeight =
    battery.height + clearances.above_terminals + clearances.shelf_thickness;

  // Floor-only shelf formula (no +1 baseline)
  const maxShelves =
    tierHeight > 0
      ? Math.max(0, Math.floor(availableHeight / tierHeight))
      : 0;

  const maxBlocksPerCompartment = maxBlocksPerShelf * maxShelves;
  // EBATT-058: total capacity = per-compartment × compartments
  let maxBlocksPerCabinet = maxBlocksPerCompartment * compartments;

  // EBATT-058: Total weight constraint (max_total_load_kg)
  const maxTotalLoadKg = cabinet.maxTotalLoadKg;
  if (
    batteryWeightKg &&
    batteryWeightKg > 0 &&
    maxTotalLoadKg &&
    maxTotalLoadKg > 0
  ) {
    const totalWeightLimited = Math.floor(maxTotalLoadKg / batteryWeightKg);
    maxBlocksPerCabinet = Math.min(maxBlocksPerCabinet, totalWeightLimited);
  }

  const blocksPerCabinet =
    maxBlocksPerCabinet > 0
      ? Math.min(maxBlocksPerCabinet, totalBatteryCount)
      : 0;

  const cabinetsRequired =
    blocksPerCabinet > 0 ? Math.ceil(totalBatteryCount / blocksPerCabinet) : 1;

  const batteriesForThisCabinet = Math.min(totalBatteryCount, blocksPerCabinet);
  const shelvesRequired =
    maxBlocksPerShelf > 0
      ? Math.ceil(batteriesForThisCabinet / maxBlocksPerShelf)
      : 1;

  // Fill width-first, then depth, then shelves — avoids grid overshoot
  const selectedBlocksWidth = Math.min(maxBlocksWidth, batteriesForThisCabinet);
  const selectedBlocksDepth =
    selectedBlocksWidth > 0
      ? Math.min(
          maxBlocksDepth,
          Math.ceil(batteriesForThisCabinet / selectedBlocksWidth),
        )
      : 0;
  const perShelfCapacity = selectedBlocksWidth * selectedBlocksDepth;
  const selectedShelves =
    perShelfCapacity > 0
      ? Math.min(
          Math.ceil(batteriesForThisCabinet / perShelfCapacity),
          maxShelves,
        )
      : Math.min(Math.max(shelvesRequired, 1), maxShelves);

  // Remaining space accounts for inter-block gaps
  const remainingWidth =
    availableWidth -
    selectedBlocksWidth * battery.width -
    Math.max(0, selectedBlocksWidth - 1) * gap;
  const remainingDepth =
    availableDepth -
    selectedBlocksDepth * battery.depth -
    Math.max(0, selectedBlocksDepth - 1) * gap;

  const isCharger = electronics > 0;

  const systemData: BatterySystemData = {
    project: {
      name: "Generated Layout",
      description: `${totalBatteryCount} batteries in ${cabinet.name}`,
      version: 1,
      created: new Date().toISOString(),
      edited: new Date().toISOString(),
    },
    cabinet: {
      cabinet_type: cabinet.name,
      depth: cabinet.depth,
      width: cabinet.width,
      height: cabinet.height,
      wall_thickness: wt,
      lowest_shelf_height: 0,
      inner_width: innerWidth,
      inner_depth: innerDepth,
      inner_height: innerHeight,
      door_config: cabinet.doorConfig,
      plinth_height: plinth,
      top_vent_height: topVent,
    },
    charger_cabinet: {
      charger_cabinet_has_blocks: isCharger,
      charger_cabinet_max_battery_shelves: isCharger ? maxShelves : 0,
      charger_cabinet_actual_battery_shelves: selectedShelves,
      battery_cabinet_shelves: selectedShelves,
    },
    battery: {
      name: battery.name ?? "Battery",
      depth: battery.depth,
      width: battery.width,
      height: battery.height,
    },
    clearances: {
      rear: clearances.rear,
      side: clearances.side,
      above_terminals: clearances.above_terminals,
      between_blocks: clearances.between_blocks,
      shelf_thickness: clearances.shelf_thickness,
      between_cabinets: clearances.between_cabinets,
    },
    layout: {
      max_num_blocks_depth: maxBlocksDepth,
      max_num_blocks_width: maxBlocksWidth,
      max_shelves_per_compartment: maxShelves,
      max_blocks_per_shelf: maxBlocksPerShelf,
      max_blocks_per_compartment: maxBlocksPerCompartment,
      compartments_per_cabinet: compartments,
      available_depth_per_shelf: availableDepth,
      available_width_per_shelf: availableWidth,
      selected_num_blocks_depth: selectedBlocksDepth,
      selected_num_blocks_width: selectedBlocksWidth,
      selected_shelves_per_compartment: selectedShelves,
      remaining_depth_per_shelf: remainingDepth,
      remaining_width_per_shelf: remainingWidth,
      blocks_per_cabinet: blocksPerCabinet,
      shelves_required: shelvesRequired,
      shelves_containing_blocks: selectedShelves,
      balance_of_shelves: maxShelves - selectedShelves,
      total_blocks_in_all_cabinets: totalBatteryCount,
      num_additional_cabinets: cabinetsRequired,
      total_cabinets: 1,
      all_cabinets_depth: cabinet.depth,
      all_cabinets_width: cabinet.width,
      all_cabinets_height: cabinet.height,
      total_blocks_in_system: batteriesForThisCabinet,
      total_blocks_in_system_if_equal_arrangement: batteriesForThisCabinet,
      balance_of_blocks: 0,
      total_system_depth: cabinet.depth,
      total_system_width: cabinet.width,
      total_system_height: cabinet.height,
      // Derived fields — computed by processBatterySystemData
      total_system_width_with_gaps: 0,
      shelf_spacing: 0,
      max_allowable_shelf_height: 0,
      first_battery_position_width: 0,
      first_battery_position_height: 0,
      battery_height_spacing: 0,
      first_battery_position_depth: 0,
      max_battery_position_width: 0,
      battery_width_spacing: 0,
    },
    rendering: {
      cabinet_x_offset: 0,
      cabinet_y_offset: 0,
      cabinet_z_offset: 0,
      start_x: 0,
      shelf_color: "",
      shelf_error_color: "",
      battery_color: "",
      battery_error_color: "",
    },
  };

  return {
    systemData,
    cabinetsRequired,
    blocksPerCabinet,
    layoutVersion: 2,
    isChargerCabinet: isCharger,
  };
}

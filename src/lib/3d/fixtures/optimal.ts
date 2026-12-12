/**
 * Production data: backs the "Demo Fixtures" dropdown on /room-layout-3d
 * (RoomLayout3DClient.tsx), so this ships in the client bundle. Tests also
 * import it. It lived under `src/lib/3d/__tests__/fixtures/` until 2026-08-13;
 * that made it the sole counterexample to "nothing under `__tests__/` reaches
 * the Worker/client bundle" — a rule used to decide whether a merge needs a
 * `wrangler deploy`. Do not move it back under `__tests__/`.
 */
import { type BatterySystemData } from "../battery-system-schema";

export const data: BatterySystemData = {
  project: {
    name: "3D Workable State",
    description:
      "Optimal arrangement of 4 x ST-1255 in 600 x 600 x 400 (W, H, D) mm Wall Mount Cabinet",
    version: 1,
    created: "2024-10-06 10:12:15",
    edited: "2024-10-07 14:12:28",
  },
  cabinet: {
    cabinet_type: "WM664IP21 - Wall-mount Cabinet: 400W x 400D x 400H",
    depth: 400,
    width: 600,
    height: 600,
    wall_thickness: 0,
    lowest_shelf_height: 0,
    inner_width: 0,
    inner_depth: 0,
    inner_height: 0,
  },
  charger_cabinet: {
    charger_cabinet_has_blocks: false,
    charger_cabinet_max_battery_shelves: 0,
    charger_cabinet_actual_battery_shelves: 2,
    battery_cabinet_shelves: 2,
  },
  battery: {
    name: "ST-1255",
    depth: 228,
    width: 137,
    height: 213,
  },
  clearances: {
    rear: 25,
    side: 25,
    above_terminals: 85,
    between_blocks: 5,
    shelf_thickness: 35,
    between_cabinets: 0,
  },
  layout: {
    max_num_blocks_depth: 1,
    max_num_blocks_width: 4,
    max_shelves_per_compartment: 2,
    max_blocks_per_shelf: 4,
    max_blocks_per_compartment: 8,
    compartments_per_cabinet: 1,
    available_depth_per_shelf: 375,
    available_width_per_shelf: 550,
    selected_num_blocks_depth: 1,
    selected_num_blocks_width: 2,
    selected_shelves_per_compartment: 2,
    remaining_depth_per_shelf: 147,
    remaining_width_per_shelf: 276,
    blocks_per_cabinet: 4,
    shelves_required: 2,
    shelves_containing_blocks: 2,
    balance_of_shelves: 0,
    total_blocks_in_all_cabinets: 4,
    num_additional_cabinets: 1,
    total_cabinets: 1,
    all_cabinets_depth: 400,
    all_cabinets_width: 600,
    all_cabinets_height: 600,
    total_blocks_in_system: 4,
    total_blocks_in_system_if_equal_arrangement: 4,
    balance_of_blocks: 0,
    total_system_depth: 400,
    total_system_width: 600,
    total_system_height: 600,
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

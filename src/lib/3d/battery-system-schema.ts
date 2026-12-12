import { z } from "zod";

export const BatterySystemSchema = z.object({
  project: z.object({
    name: z.string(),
    description: z.string(),
    version: z.number(),
    created: z.string(),
    edited: z.string(),
  }),
  cabinet: z.object({
    cabinet_type: z.string(),
    depth: z.number(),
    width: z.number(),
    height: z.number(),
    wall_thickness: z.number(),
    lowest_shelf_height: z.number(),
    inner_width: z.number(),
    inner_depth: z.number(),
    inner_height: z.number(),
    /** EBATT-313: catalog door configuration (CabinetDoorConfig). Absent on
     *  legacy/custom templates → renderer defaults to "single_front". */
    door_config: z
      .enum(["single_front", "double_front", "front_rear", "front_access"])
      .optional(),
    /** EBATT-313: plinth band height. mm from computeLayout, meters after
     *  convertSystemToMeters. Absent or 0 → no plinth rendered. */
    plinth_height: z.number().optional(),
    /** EBATT-313: top vent band height (same unit convention). */
    top_vent_height: z.number().optional(),
  }),
  charger_cabinet: z.object({
    charger_cabinet_has_blocks: z.boolean(),
    charger_cabinet_max_battery_shelves: z.number(),
    charger_cabinet_actual_battery_shelves: z.number(),
    battery_cabinet_shelves: z.number(),
  }),
  battery: z.object({
    name: z.string(),
    depth: z.number(),
    width: z.number(),
    height: z.number(),
  }),
  clearances: z.object({
    rear: z.number(),
    side: z.number(),
    above_terminals: z.number(),
    between_blocks: z.number(),
    shelf_thickness: z.number(),
    between_cabinets: z.number(),
  }),
  layout: z.object({
    max_num_blocks_depth: z.number(),
    max_num_blocks_width: z.number(),
    max_shelves_per_compartment: z.number(),
    max_blocks_per_shelf: z.number(),
    max_blocks_per_compartment: z.number(),
    compartments_per_cabinet: z.number(),
    available_depth_per_shelf: z.number(),
    available_width_per_shelf: z.number(),
    selected_num_blocks_depth: z.number(),
    selected_num_blocks_width: z.number(),
    selected_shelves_per_compartment: z.number(),
    remaining_depth_per_shelf: z.number(),
    remaining_width_per_shelf: z.number(),
    blocks_per_cabinet: z.number(),
    shelves_required: z.number(),
    shelves_containing_blocks: z.number(),
    balance_of_shelves: z.number(),
    total_blocks_in_all_cabinets: z.number(),
    num_additional_cabinets: z.number(),
    total_cabinets: z.number(),
    all_cabinets_depth: z.number(),
    all_cabinets_width: z.number(),
    all_cabinets_height: z.number(),
    total_blocks_in_system: z.number(),
    total_blocks_in_system_if_equal_arrangement: z.number(),
    balance_of_blocks: z.number(),
    total_system_depth: z.number(),
    total_system_width: z.number(),
    total_system_height: z.number(),
    total_system_width_with_gaps: z.number(),
    shelf_spacing: z.number(),
    max_allowable_shelf_height: z.number(),
    first_battery_position_width: z.number(),
    first_battery_position_height: z.number(),
    battery_height_spacing: z.number(),
    first_battery_position_depth: z.number(),
    max_battery_position_width: z.number(),
    battery_width_spacing: z.number(),
  }),
  rendering: z.object({
    cabinet_x_offset: z.number(),
    cabinet_y_offset: z.number(),
    cabinet_z_offset: z.number(),
    start_x: z.number(),
    shelf_color: z.string(),
    shelf_error_color: z.string(),
    battery_color: z.string(),
    battery_error_color: z.string(),
  }),
});

export type BatterySystemData = z.infer<typeof BatterySystemSchema>;

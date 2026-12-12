/**
 * Processes raw battery system data (in millimeters) — computes derived fields
 * like inner dimensions, shelf spacing, battery positions, and rendering offsets.
 * Returns data converted to meters via convertSystemToMeters().
 */
import { type BatterySystemData } from "./battery-system-schema";
import convertSystemToMeters from "./convert-to-meters";

export type UnprocessedBatterySystemData = Omit<
  BatterySystemData,
  "rendering"
> & {
  rendering?: {
    cabinet_x_offset?: number;
    cabinet_y_offset?: number;
    cabinet_z_offset?: number;
    start_x?: number;
    shelf_color?: string;
    shelf_error_color?: string;
    battery_color?: string;
    battery_error_color?: string;
  };
};

export default function processBatterySystemData(
  data: UnprocessedBatterySystemData,
): BatterySystemData {
  const processedData = structuredClone(data);
  const { battery, cabinet, clearances, layout } = processedData;

  // Legacy path: pre-EBATT-056 computeLayout emitted wall_thickness=0 and
  // did not subtract it from available_width. Guard prevents double-subtraction
  // now that EBATT-056 sets wall_thickness > 0 and already accounts for it.
  if (cabinet.wall_thickness === 0) {
    cabinet.wall_thickness = 3;
    layout.available_width_per_shelf -= 2 * cabinet.wall_thickness;
  }

  cabinet.inner_width = cabinet.width - 2 * cabinet.wall_thickness;
  cabinet.inner_height = cabinet.height - 2 * cabinet.wall_thickness;
  cabinet.inner_depth = cabinet.depth - cabinet.wall_thickness;

  clearances.between_cabinets = clearances.between_cabinets || 10;

  layout.total_system_width_with_gaps =
    layout.total_system_width +
    clearances.between_cabinets * (layout.total_cabinets - 1);

  layout.shelf_spacing =
    clearances.shelf_thickness + clearances.above_terminals + battery.height;

  const rendering = {
    cabinet_x_offset: cabinet.width / 2 - cabinet.wall_thickness / 2,
    cabinet_y_offset: cabinet.height / 2 - cabinet.wall_thickness / 2,
    cabinet_z_offset: cabinet.depth / 2 - cabinet.wall_thickness / 2,
    start_x: -layout.total_system_width_with_gaps / 2 + cabinet.width / 2,
    shelf_color: "#161434",
    shelf_error_color: "#761414",
    battery_color: "#134333",
    battery_error_color: "#a34333",
  };

  cabinet.lowest_shelf_height =
    cabinet.wall_thickness / 2 +
    clearances.shelf_thickness / 2 -
    rendering.cabinet_y_offset;

  layout.max_allowable_shelf_height =
    cabinet.inner_height +
    cabinet.lowest_shelf_height -
    clearances.above_terminals -
    battery.height -
    clearances.shelf_thickness;

  layout.first_battery_position_height = cabinet.lowest_shelf_height;
  layout.battery_height_spacing =
    layout.shelf_spacing + clearances.shelf_thickness / 2;

  layout.first_battery_position_width = clearances.side + battery.width / 2;
  layout.first_battery_position_depth = 0;
  layout.battery_width_spacing = 1;

  layout.max_battery_position_width =
    cabinet.inner_width -
    battery.width / 2 -
    clearances.side -
    rendering.cabinet_x_offset;

  return convertSystemToMeters({
    ...processedData,
    rendering,
  } as BatterySystemData);
}

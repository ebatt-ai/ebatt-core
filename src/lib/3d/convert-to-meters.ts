import { type BatterySystemData } from "./battery-system-schema";

export default function convertSystemToMeters(
  data: BatterySystemData,
): BatterySystemData {
  const newData = structuredClone(data);
  const { battery, cabinet, clearances, layout, rendering } = newData;

  cabinet.depth /= 1000;
  cabinet.width /= 1000;
  cabinet.height /= 1000;
  cabinet.inner_width /= 1000;
  cabinet.inner_depth /= 1000;
  cabinet.inner_height /= 1000;
  cabinet.wall_thickness /= 1000;
  cabinet.lowest_shelf_height /= 1000;
  if (cabinet.plinth_height !== undefined) cabinet.plinth_height /= 1000;
  if (cabinet.top_vent_height !== undefined) cabinet.top_vent_height /= 1000;

  battery.depth /= 1000;
  battery.width /= 1000;
  battery.height /= 1000;

  clearances.rear /= 1000;
  clearances.side /= 1000;
  clearances.above_terminals /= 1000;
  clearances.between_blocks /= 1000;
  clearances.shelf_thickness /= 1000;
  clearances.between_cabinets /= 1000;

  layout.all_cabinets_depth /= 1000;
  layout.all_cabinets_width /= 1000;
  layout.all_cabinets_height /= 1000;
  layout.total_system_width_with_gaps /= 1000;
  layout.shelf_spacing /= 1000;
  layout.max_allowable_shelf_height /= 1000;
  layout.available_width_per_shelf /= 1000;
  layout.total_system_depth /= 1000;
  layout.total_system_width /= 1000;
  layout.total_system_height /= 1000;
  layout.first_battery_position_height /= 1000;
  layout.battery_height_spacing /= 1000;
  layout.first_battery_position_width /= 1000;
  layout.first_battery_position_depth /= 1000;
  layout.max_battery_position_width /= 1000;
  layout.battery_width_spacing /= 1000;

  rendering.cabinet_x_offset /= 1000;
  rendering.cabinet_y_offset /= 1000;
  rendering.cabinet_z_offset /= 1000;
  rendering.start_x /= 1000;

  return newData;
}

"use client";

import type { BatterySystemData } from "@/lib/3d/battery-system-schema";
import {
  computeBatteryRowLayout,
  actualSideClearance,
} from "@/lib/3d/battery-row-layout";
import DimensionAnnotation from "../annotations/DimensionAnnotation";

type ClearanceAnnotationsProps = {
  data: BatterySystemData;
  visible: boolean;
};

/**
 * Renders dimension annotations for cabinet clearances:
 * rear, side, above_terminals, and between_blocks.
 *
 * Positioned programmatically relative to cabinet inner geometry.
 * Must be a child of the SpatialCabinet group (inherits cabinet transform).
 */
export default function ClearanceAnnotations({
  data,
  visible,
}: ClearanceAnnotationsProps): React.ReactElement | null {
  if (!visible) return null;

  const { battery, cabinet, clearances, layout, rendering } = data;

  // Cabinet inner geometry (meters, origin at cabinet center)
  const halfW = cabinet.inner_width / 2;
  const halfD = cabinet.inner_depth / 2;
  const cabinetTop = rendering.cabinet_y_offset;

  // Actual remaining per-side clearance: the real gap between the centered
  // battery row edge and the cabinet inner wall. The entered `clearances.side`
  // is a MINIMUM; this is the geometric value the row actually leaves. Mirror
  // the row-layout input mapping from Batteries.tsx so the annotated geometry
  // matches the rendered battery row exactly.
  const rowLayout = computeBatteryRowLayout({
    innerWidth: cabinet.inner_width,
    batteryWidth: battery.width,
    numBlocksWidth: layout.selected_num_blocks_width,
    availableWidthPerShelf: layout.available_width_per_shelf,
    betweenBlocks: clearances.between_blocks,
    side: clearances.side,
  });
  const actualSide = actualSideClearance(rowLayout, cabinet.inner_width);

  // Rear clearance: depth-axis gap between back wall and first battery row
  const rearSize = clearances.rear;
  const rearAnnotation = rearSize > 0.001 ? (
    <DimensionAnnotation
      key="rear"
      dimension="depth"
      label={`Rear ${fmt(rearSize)}`}
      color="#2563eb"
      autoHide={false}
      depthTest={false}
      lineOffset={0.08}
      textSize={0.06}
      anchor={[0, 1, -1]}
      objectCenter={[0, cabinetTop * 0.6, -halfD + rearSize / 2]}
      objectSize={[cabinet.inner_width, 0, rearSize]}
    />
  ) : null;

  // Side clearance: width-axis gap between side wall and battery edge.
  // Driven by the ACTUAL computed per-side clearance (not the entered minimum).
  // When the row overflows, actualSide may be <= 0; a zero/negative-width
  // dimension line is meaningless and the overshoot is surfaced elsewhere
  // (SpatialCabinet violation styling), so the annotation is hidden.
  const sideAnnotation = actualSide > 0.001 ? (
    <DimensionAnnotation
      key="side"
      dimension="width"
      label={`Side ${fmt(actualSide)}`}
      color="#2563eb"
      autoHide={false}
      depthTest={false}
      lineOffset={0.08}
      textSize={0.06}
      anchor={[1, 1, 0]}
      objectCenter={[halfW - actualSide / 2, cabinetTop * 0.6, 0]}
      objectSize={[actualSide, 0, cabinet.inner_depth]}
    />
  ) : null;

  // Terminal-to-shelf-above height: height-axis gap from the battery terminals
  // (top of topmost battery) up to the lower edge of the shelf above (#224).
  const aboveSize = clearances.above_terminals;
  const topShelfY = layout.first_battery_position_height +
    (layout.selected_shelves_per_compartment - 1) * layout.battery_height_spacing +
    data.battery.height;
  const aboveAnnotation = aboveSize > 0.001 ? (
    <DimensionAnnotation
      key="above"
      dimension="height"
      label={`Terminal to shelf ${fmt(aboveSize)}`}
      color="#16a34a"
      autoHide={false}
      depthTest={false}
      lineOffset={0.08}
      textSize={0.06}
      anchor={[1, 0, 1]}
      objectCenter={[halfW + 0.02, topShelfY + aboveSize / 2, halfD]}
      objectSize={[0, aboveSize, 0]}
    />
  ) : null;

  // Between-blocks clearance: width-axis gap between adjacent batteries
  const betweenSize = clearances.between_blocks;
  const hasTwoBlocks = layout.selected_num_blocks_width >= 2;
  const betweenAnnotation = betweenSize > 0.001 && hasTwoBlocks ? (
    <DimensionAnnotation
      key="between"
      dimension="width"
      label={`Gap ${fmt(betweenSize)}`}
      color="#ea580c"
      autoHide={false}
      depthTest={false}
      lineOffset={0.08}
      textSize={0.06}
      anchor={[0, 1, 1]}
      objectCenter={[0, cabinetTop * 0.4, halfD + 0.02]}
      objectSize={[betweenSize, 0, 0]}
    />
  ) : null;

  return (
    <group name="ClearanceAnnotations">
      {rearAnnotation}
      {sideAnnotation}
      {aboveAnnotation}
      {betweenAnnotation}
    </group>
  );
}

/** Format meters to mm string for labels. */
function fmt(meters: number): string {
  return `${Math.round(meters * 1000)}mm`;
}

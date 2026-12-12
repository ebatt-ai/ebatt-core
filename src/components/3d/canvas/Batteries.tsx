"use client";

import { type BatterySystemData } from "@/lib/3d/battery-system-schema";
import { computeBatteryRowLayout } from "@/lib/3d/battery-row-layout";
import { intercellLinks } from "@/lib/3d/detail-scene";
import { type DimensionAnnotationProps } from "../annotations/DimensionAnnotation";

import Block from "./Block";
import BatteryTerminals from "./details/BatteryTerminals";

const annotationProps = {
  extensionLines: true,
  textSize: 0.03,
  lineOffset: 0.05,
  color: "white",
  lineThickness: 2,
  label: "Battery",
  visibleDistance: 6,
} as Partial<DimensionAnnotationProps>;

export default function Batteries({
  data,
  targetBatteryCount,
}: {
  data: BatterySystemData;
  targetBatteryCount?: number;
}): React.ReactElement[] {
  const { battery, cabinet, clearances, layout, rendering } = data;

  let rendered = 0;
  // EBATT-313 Sprint 5 (D1): UN-nudged centers of exactly the rendered
  // batteries — the 0.0001 error nudge would fracture intercellLinks' rows.
  const centers: { x: number; y: number; z: number }[] = [];

  // Shelf-invariant: the centered battery row geometry is identical on every
  // shelf, so compute it once (wIndex only indexes into rowLayout.xCenters).
  const rowLayout = computeBatteryRowLayout({
    innerWidth: cabinet.inner_width,
    batteryWidth: battery.width,
    numBlocksWidth: layout.selected_num_blocks_width,
    availableWidthPerShelf: layout.available_width_per_shelf,
    betweenBlocks: clearances.between_blocks,
    side: clearances.side,
  });

  const elements = Array.from({ length: layout.selected_shelves_per_compartment }).flatMap(
    (_, hIndex) =>
      Array.from({ length: layout.selected_num_blocks_width }).flatMap(
        (_, wIndex) =>
          Array.from({ length: layout.selected_num_blocks_depth }).map(
            (_, dIndex) => {
              if (
                targetBatteryCount !== undefined &&
                rendered >= targetBatteryCount
              ) {
                return null;
              }
              rendered++;
              const blockX = rowLayout.xCenters[wIndex];

              const blockY =
                layout.first_battery_position_height +
                layout.battery_height_spacing * hIndex +
                battery.height / 2;

              const blockZ =
                -cabinet.inner_depth / 2 +
                battery.depth / 2 +
                +clearances.rear +
                dIndex * (battery.depth + clearances.between_blocks);

              centers.push({ x: blockX, y: blockY, z: blockZ });

              let error = false;
              // Small nudge to avoid z-fighting when error blocks overlap normal blocks
              let positionNudge = 0;

              if (
                rowLayout.overflow ||
                blockZ + battery.depth / 2 + clearances.rear >
                  cabinet.inner_depth / 2 ||
                blockY + battery.height / 2 >
                  cabinet.inner_height +
                    cabinet.lowest_shelf_height -
                    clearances.above_terminals
              ) {
                error = true;
                positionNudge = 0.0001;
              }

              return (
                <Block
                  key={`${hIndex}-${wIndex}-${dIndex}`}
                  size={[battery.width, battery.height, battery.depth]}
                  position={[
                    blockX + positionNudge,
                    blockY + positionNudge,
                    blockZ + positionNudge,
                  ]}
                  family="battery"
                  materialProps={{
                    color: error
                      ? rendering.battery_error_color
                      : rendering.battery_color,
                  }}
                  annotations={
                    wIndex === 0 &&
                    hIndex ===
                      layout.selected_shelves_per_compartment - 1 &&
                    dIndex === layout.selected_num_blocks_depth - 1
                      ? {
                          width: {
                            ...annotationProps,
                            inset: false,
                            anchor: [0, 1, 1],
                            objectCenter: [
                              0,
                              battery.height / 2,
                              battery.depth / 2,
                            ],
                            objectSize: [battery.width, 0, 0],
                          },
                          depth: {
                            ...annotationProps,
                            anchor: [1, 1, 0],
                            objectCenter: [
                              battery.width / 2,
                              battery.height / 2,
                              0,
                            ],
                            objectSize: [0, 0, battery.depth],
                          },
                          height: {
                            ...annotationProps,
                            anchor: [-1, 0, 1],
                            objectCenter: [
                              -battery.width / 2,
                              0,
                              battery.depth / 2,
                            ],
                            objectSize: [0, battery.height, 0],
                          },
                        }
                      : {}
                  }
                />
              );
            },
          ),
      ),
  );

  return [
    ...elements.filter((el): el is React.ReactElement => el !== null),
    // D7: internally gated (presentation-only) — Engineering tree unchanged.
    <BatteryTerminals
      key="battery-terminals"
      centers={centers}
      batteryM={battery}
      links={intercellLinks(centers, battery)}
    />,
  ];
}

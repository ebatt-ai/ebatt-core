"use client";

import { type BatterySystemData } from "@/lib/3d/battery-system-schema";
import { type DimensionAnnotationProps } from "../annotations/DimensionAnnotation";

import Block from "./Block";

const annotationProps = {
  extensionLines: true,
  textSize: 0.03,
  lineOffset: -0.08,
  color: "white",
  lineThickness: 2,
  visibleDistance: 6,
} as Partial<DimensionAnnotationProps>;

export default function Shelves({
  data,
}: {
  data: BatterySystemData;
}): React.ReactElement[] {
  const { cabinet, clearances, layout, rendering } = data;

  return Array.from({ length: layout.selected_shelves_per_compartment }).map(
    (_, index) => {
      const shelfY = cabinet.lowest_shelf_height + layout.shelf_spacing * index;

      const error =
        shelfY + clearances.shelf_thickness >
        layout.max_allowable_shelf_height;

      return (
        <Block
          name={`Shelf ${index}`}
          key={index}
          size={[
            cabinet.inner_width,
            clearances.shelf_thickness,
            cabinet.inner_depth,
          ]}
          position={[0, shelfY, 0]}
          family="shelf"
          materialProps={{
            color: error ? rendering.shelf_error_color : rendering.shelf_color,
          }}
          annotations={
            index === layout.selected_shelves_per_compartment - 1
              ? {
                  width: {
                    ...annotationProps,
                    extensionLines: false,
                    inset: false,
                    anchor: [0, 1, 1],
                    label: "Shelf width",
                    rotationDirection: "cw",
                  },
                  depth: {
                    ...annotationProps,
                    rotationDirection: "cw",
                    label: "Shelf depth",
                    anchor: [-1, 1, 0],
                  },
                  height: {
                    ...annotationProps,
                    lineOffset: 0.05,
                    anchor: [-1, 0, 1],
                  },
                }
              : {}
          }
        />
      );
    },
  );
}

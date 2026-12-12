"use client";

import { useEffect, useRef } from "react";
import { type Group } from "three";

import { type BatterySystemData } from "@/lib/3d/battery-system-schema";
import DimensionAnnotation, {
  type DimensionAnnotationRef,
} from "../annotations/DimensionAnnotation";

import Cabinet from "./Cabinet";

type BatterySystemProps = {
  data: BatterySystemData;
};

export default function BatterySystem({
  data,
}: BatterySystemProps): React.ReactElement {
  const { cabinet, clearances, layout, rendering } = data;
  const widthAnnotation = useRef<DimensionAnnotationRef>(null);
  const depthAnnotation = useRef<DimensionAnnotationRef>(null);
  const heightAnnotation = useRef<DimensionAnnotationRef>(null);
  const groupRef = useRef<Group>(null);

  useEffect(() => {
    if (groupRef.current) {
      widthAnnotation.current?.update();
      depthAnnotation.current?.update();
      heightAnnotation.current?.update();
    }
  }, [data]);

  return (
    <>
      <group name="Battery System" ref={groupRef}>
        {Array.from({ length: layout.total_cabinets }).map((_, index) => (
          <Cabinet
            name={`Cabinet ${index}`}
            key={index}
            data={data}
            position={[
              rendering.start_x +
                index * (cabinet.width + clearances.between_cabinets),
              rendering.cabinet_y_offset,
              0,
            ]}
          />
        ))}
        <DimensionAnnotation
          ref={widthAnnotation}
          dimension="width"
          textSize={0.05}
          lineOffset={0.2}
          color="white"
          lineThickness={2}
          label="Total System Width"
          visibleDistance={10}
          rotationDirection="cw"
          anchor={[0, 1, -1]}
        />
        <DimensionAnnotation
          ref={depthAnnotation}
          dimension="depth"
          textSize={0.05}
          lineOffset={0.2}
          color="white"
          lineThickness={2}
          label="Total System Depth"
          rotationDirection="cw"
          visibleDistance={10}
          anchor={[1, 1, 0]}
        />
        <DimensionAnnotation
          ref={heightAnnotation}
          dimension="height"
          textSize={0.05}
          lineOffset={0.2}
          color="white"
          lineThickness={2}
          label="Total System Height"
          visibleDistance={10}
          anchor={[-1, 0, -1]}
        />
      </group>
    </>
  );
}

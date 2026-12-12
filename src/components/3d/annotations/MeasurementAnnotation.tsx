"use client";

import { useMemo } from "react";
import { Quaternion } from "three";
import { type ThreeEvent } from "@react-three/fiber";

import {
  MEASURE_COLOR,
  MEASURE_ENDPOINT_RADIUS_M,
  MEASURE_LINE_OFFSET_M,
  MEASURE_TEXT_SIZE,
  segmentFrame,
  type Measurement,
} from "@/lib/3d/measurement";

import DimensionAnnotation from "./DimensionAnnotation";

type MeasurementAnnotationProps = {
  measurement: Measurement;
  /** Endpoint-dot deletion is active only while measure mode is armed (D4). */
  armed: boolean;
  onDelete: (id: string) => void;
};

/**
 * A two-point measurement rendered by REUSING DimensionAnnotation (EBATT-293
 * explicit-prop path) inside a segment-aligned group: local +X runs a→b, so
 * dimension="width" with objectSize=[lengthM,0,0] draws the line, arrows and
 * the billboarded "<mm> mm" readout for the segment (spec §2.6 D1).
 * autoHide=false: measurements never quadrant/distance-fade (room-scale spans
 * exceed the stack's 4 m default visibleDistance).
 */
export default function MeasurementAnnotation({
  measurement,
  armed,
  onDelete,
}: MeasurementAnnotationProps): React.ReactElement | null {
  const frame = useMemo(
    () => segmentFrame(measurement.a, measurement.b),
    [measurement],
  );
  const quaternion = useMemo(
    () => new Quaternion(...frame.quaternion),
    [frame],
  );

  if (frame.lengthM <= 0) return null;

  const handleDelete = (e: ThreeEvent<MouseEvent>): void => {
    e.stopPropagation(); // never doubles as a MeasureGroup pick
    onDelete(measurement.id);
  };

  return (
    <group
      name={`Measurement-${measurement.id}`}
      position={frame.midpoint}
      quaternion={quaternion}
    >
      <DimensionAnnotation
        dimension="width"
        objectCenter={[0, 0, 0]}
        objectSize={[frame.lengthM, 0, 0]}
        autoHide={false}
        extensionLines={false}
        arrows
        lineOffset={MEASURE_LINE_OFFSET_M}
        label={measurement.id}
        color={MEASURE_COLOR}
        textSize={MEASURE_TEXT_SIZE}
        lineThickness={2}
      />
      {([-frame.lengthM / 2, frame.lengthM / 2] as const).map((x) => (
        <mesh
          key={x}
          name={`MeasurementEndpoint-${measurement.id}`}
          position={[x, 0, 0]}
          onClick={armed ? handleDelete : undefined}
        >
          <sphereGeometry args={[MEASURE_ENDPOINT_RADIUS_M, 12, 12]} />
          <meshBasicMaterial color={MEASURE_COLOR} depthTest={false} transparent opacity={0.9} />
        </mesh>
      ))}
    </group>
  );
}

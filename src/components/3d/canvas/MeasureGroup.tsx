"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Billboard } from "@react-three/drei/core/Billboard";
import { Line } from "@react-three/drei/core/Line";
import { Text } from "@react-three/drei/core/Text";
import { useThree, type ThreeEvent } from "@react-three/fiber";

import {
  distanceMm,
  MEASURE_COLOR,
  MEASURE_ENDPOINT_RADIUS_M,
  MEASURE_TEXT_SIZE,
  pickMeasurePoint,
  type Measurement,
  type MeasurePoint,
} from "@/lib/3d/measurement";

import MeasurementAnnotation from "../annotations/MeasurementAnnotation";

export type MeasureGroupProps = {
  armed: boolean;
  measurements: readonly Measurement[];
  pendingPoint: MeasurePoint | null;
  /** rackIds of the current scene — the equipment side of the §2.4 whitelist. */
  rackIds: ReadonlySet<string>;
  onPick: (point: MeasurePoint) => void;
  onDelete: (id: string) => void;
  children: ReactNode;
};

type MeasurePreviewHandle = { update: (point: MeasurePoint | null) => void };

/** Rubber-band leaf: own state so per-pointermove re-renders never touch the
 *  (large) wrapped scene — the parent drives it imperatively via the handle
 *  (the DimensionAnnotationRef.update() discipline). */
const MeasurePreview = forwardRef<MeasurePreviewHandle, { origin: MeasurePoint }>(
  function MeasurePreview({ origin }, ref) {
    const [target, setTarget] = useState<MeasurePoint | null>(null);
    const invalidate = useThree((s) => s.invalidate);
    useImperativeHandle(
      ref,
      () => ({
        update: (p) => {
          setTarget(p);
          invalidate(); // demand frameloop (§2.2)
        },
      }),
      [invalidate],
    );
    if (!target) return null;
    const mid: MeasurePoint = [
      (origin[0] + target[0]) / 2,
      (origin[1] + target[1]) / 2,
      (origin[2] + target[2]) / 2,
    ];
    return (
      <group name="MeasurementPreview">
        <Line
          points={[origin, target]}
          color={MEASURE_COLOR}
          lineWidth={1.5}
          dashed
          dashSize={0.05}
          gapSize={0.05}
          transparent
          opacity={0.8}
          depthTest={false}
        />
        <Billboard position={mid}>
          <Text
            fontSize={MEASURE_TEXT_SIZE}
            color={MEASURE_COLOR}
            anchorX="center"
            anchorY="bottom"
            material-depthTest={false}
          >
            {distanceMm(origin, target).toFixed(0)} mm
          </Text>
        </Billboard>
      </group>
    );
  },
);

/** §2.2(2): one invalidate renders one frame at spring-opacity≈0 under the
 *  demand frameloop; a short rAF burst lets the reused DimensionAnnotation
 *  fade-in complete deterministically after the measurement set changes. */
function useInvalidateBurst(key: number, durationMs = 800): void {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (key === 0) return;
    let raf = 0;
    const start = performance.now();
    const tick = (): void => {
      invalidate();
      if (performance.now() - start < durationMs) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [key, durationMs, invalidate]);
}

export default function MeasureGroup({
  armed,
  measurements,
  pendingPoint,
  rackIds,
  onPick,
  onDelete,
  children,
}: MeasureGroupProps): React.ReactElement {
  const invalidate = useThree((s) => s.invalidate);
  const previewRef = useRef<MeasurePreviewHandle | null>(null);

  useInvalidateBurst(measurements.length);

  const handleClick = (e: ThreeEvent<MouseEvent>): void => {
    const point = pickMeasurePoint(e.intersections, rackIds, e.delta);
    if (!point) return; // orbit drag (D2) or non-measurable surface (§2.4)
    onPick(point);
    invalidate();
  };

  const handleMove = (e: ThreeEvent<PointerEvent>): void => {
    // delta gate does not apply to hover — pass 0.
    previewRef.current?.update(pickMeasurePoint(e.intersections, rackIds, 0));
  };

  return (
    <group
      name="MeasureGroup"
      // D3 (beyond §4.3 verbatim): the wrapper is now the top-level spatial
      // group — the EBATT-010 GLB-tilt fix's (03a75b47) contamination target.
      // A pure event wrapper at origin must always export at identity.
      userData={{ exportRotation: "identity" }}
      onClick={armed ? handleClick : undefined}
      onPointerMove={armed && pendingPoint ? handleMove : undefined}
    >
      {children}
      {measurements.map((m) => (
        <MeasurementAnnotation key={m.id} measurement={m} armed={armed} onDelete={onDelete} />
      ))}
      {pendingPoint && (
        <>
          <mesh name="MeasurementPending" position={pendingPoint}>
            <sphereGeometry args={[MEASURE_ENDPOINT_RADIUS_M, 12, 12]} />
            <meshBasicMaterial color={MEASURE_COLOR} depthTest={false} transparent opacity={0.9} />
          </mesh>
          <MeasurePreview ref={previewRef} origin={pendingPoint} />
        </>
      )}
    </group>
  );
}

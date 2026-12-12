"use client";

import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group } from "three";
import DimensionAnnotation from "../annotations/DimensionAnnotation";
import type { Dimension } from "../annotations/DimensionAnnotation";

type ViolationHighlightProps = {
  dimension: Dimension;
  overshootMm: number;
  active: boolean;
  objectCenter: [number, number, number];
  objectSize: [number, number, number];
  anchor?: [number, number, number];
};

/**
 * Pulsing red DimensionAnnotation showing clearance violations.
 * Uses direct ref mutation for opacity pulse to avoid 60fps re-renders.
 */
export default function ViolationHighlight({
  dimension,
  overshootMm,
  active,
  objectCenter,
  objectSize,
  anchor = [0, 1, 0],
}: ViolationHighlightProps): React.ReactElement | null {
  const groupRef = useRef<Group>(null);

  useFrame(({ clock }) => {
    if (!groupRef.current || !active || overshootMm <= 0) return;
    // Pulse opacity between 0.4 and 1.0 at ~1.5 Hz
    const t = clock.getElapsedTime();
    const opacity = 0.7 + 0.3 * Math.sin(t * Math.PI * 3);
    groupRef.current.traverse((child) => {
      const mesh = child as unknown as { material?: { opacity?: number; transparent?: boolean } };
      if (mesh.material && typeof mesh.material.opacity === "number") {
        mesh.material.opacity = opacity;
        mesh.material.transparent = true;
      }
    });
  });

  if (!active || overshootMm <= 0) return null;

  return (
    <group ref={groupRef} name="ViolationHighlight">
      <DimensionAnnotation
        dimension={dimension}
        label={`−${Math.round(overshootMm)}mm`}
        color="#ef4444"
        autoHide={false}
        depthTest={false}
        lineOffset={0.12}
        textSize={0.07}
        anchor={anchor}
        objectCenter={objectCenter}
        objectSize={objectSize}
      />
    </group>
  );
}

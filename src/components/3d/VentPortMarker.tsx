"use client";

import { Text } from "@react-three/drei/core/Text";

import {
  wallPortToWorld,
  wallOutwardNormal,
  type Room3D,
} from "@/lib/3d/vent-port-geometry";
import type { VentilationPort } from "@/lib/h2-visualization/types";

const INLET_COLOR = "#3b82f6"; // blue
const OUTLET_COLOR = "#f59e0b"; // amber

/** Cone offset from the frame center along the wall normal (metres). */
const ARROW_OFFSET_M = 0.2;

type VentPortMarkerProps = {
  port: VentilationPort;
  room: Room3D;
  tag: string;
  /** EBATT-818: the derived airflow label (or null). Rendered under the tag, never in place of it. */
  label?: string | null;
};

/**
 * Wall-anchored ventilation-port marker: a translucent frame on the wall, a
 * cone indicating flow direction (inlet inward, outlet outward), and a V-tag.
 * Presentational only — position and direction come entirely from the
 * vent-port-geometry module. The frame is axis-aligned (faces ±Z); on
 * east/west walls it sits edge-on, accepted for v1 (EBATT-247 Sprint 2 plan).
 */
export default function VentPortMarker({
  port,
  room,
  tag,
  label,
}: VentPortMarkerProps): React.ReactElement {
  const pos = wallPortToWorld(port, room);
  const normal = wallOutwardNormal(port.wall);
  const color = port.type === "inlet" ? INLET_COLOR : OUTLET_COLOR;
  // inlet arrow points inward (−normal), outlet outward (+normal)
  const dir = port.type === "inlet" ? -1 : 1;
  return (
    <group position={[pos.x, pos.y, pos.z]} name={`VentPort-${port.id}`}>
      <mesh>
        <boxGeometry args={[0.3, 0.3, 0.04]} />
        <meshStandardMaterial color={color} transparent opacity={0.85} />
      </mesh>
      <mesh
        position={[
          normal.x * ARROW_OFFSET_M * dir,
          normal.y * ARROW_OFFSET_M * dir,
          normal.z * ARROW_OFFSET_M * dir,
        ]}
      >
        <coneGeometry args={[0.08, 0.2, 12]} />
        <meshStandardMaterial color={color} />
      </mesh>
      {port.airflow === "fan" && (
        <mesh name={`VentFanRing-${port.id}`}>
          <torusGeometry args={[0.13, 0.02, 8, 24]} />
          <meshStandardMaterial color={color} />
        </mesh>
      )}
      <Text
        position={[0, 0.3, 0]}
        fontSize={0.22}
        color={color}
        anchorX="center"
        anchorY="middle"
      >
        {tag}
      </Text>
      {label ? (
        <Text
          position={[0, 0.06, 0]}
          fontSize={0.16}
          color={color}
          anchorX="center"
          anchorY="middle"
        >
          {label}
        </Text>
      ) : null}
    </group>
  );
}

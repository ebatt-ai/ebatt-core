"use client";

/**
 * EBATT-247 Sprint 3 — arm-and-click wall placement for ventilation ports.
 *
 * While a placement mode is armed (room + mode non-null), the hook:
 *  (a) returns four raycast pick-planes coincident with the RoomEnvelope
 *      walls (same transforms as RoomEnvelope.tsx),
 *  (b) suspends camera orbit via `controls.enabled`, and
 *  (c) converts a wall click into a VentilationPort via worldHitToPort.
 *
 * The planes are invisible by opacity-0 material, NOT `visible={false}`
 * (visible=false meshes are skipped by R3F's event raycast), and front-side
 * only: RoomEnvelope walls are translucent, so an outside camera looks
 * through the near wall — a front-face-only raycast skips the near wall's
 * back face and lands on the far wall the user actually sees (plan D1).
 */
import { useEffect } from "react";
import { useThree, type ThreeEvent } from "@react-three/fiber";

import { worldHitToPort, type Room3D } from "@/lib/3d/vent-port-geometry";
import type {
  VentilationPort,
  WallPosition,
  PortType,
} from "@/lib/h2-visualization/types";

type PickPlane = {
  wall: WallPosition;
  position: [number, number, number];
  rotationY: number;
  /** planeGeometry args [width, height]. */
  size: [number, number];
};

/** Pick-plane transforms, copied from the RoomEnvelope wall meshes. */
function wallPickPlanes(room: Room3D): PickPlane[] {
  const halfL = room.length / 2;
  const halfW = room.width / 2;
  const halfH = room.height / 2;
  return [
    {
      wall: "north",
      position: [0, halfH, -halfW],
      rotationY: 0,
      size: [room.length, room.height],
    },
    {
      wall: "south",
      position: [0, halfH, halfW],
      rotationY: Math.PI,
      size: [room.length, room.height],
    },
    {
      wall: "east",
      position: [halfL, halfH, 0],
      rotationY: -Math.PI / 2,
      size: [room.width, room.height],
    },
    {
      wall: "west",
      position: [-halfL, halfH, 0],
      rotationY: Math.PI / 2,
      size: [room.width, room.height],
    },
  ];
}

export function useWallPlacement(
  room: Room3D | null,
  mode: PortType | null,
  onPlace: (port: VentilationPort) => void,
  nextId: () => string,
): React.ReactElement | null {
  const { controls, invalidate } = useThree();
  const armed = Boolean(room && mode);

  // Camera suspension is a SIDE EFFECT — never mutate controls during render
  // (breaks under StrictMode double-render and leaks a disabled camera if the
  // hook unmounts while armed). Effect + cleanup guarantees re-enable on
  // disarm AND on unmount. `controls` arrives async after CameraControls
  // mounts (makeDefault), so it stays in the deps.
  useEffect(() => {
    const c = controls as { enabled: boolean } | null;
    if (!c || !armed) return;
    c.enabled = false;
    return () => {
      c.enabled = true;
    };
  }, [controls, armed]);

  if (!armed || !room || !mode) return null;

  const handleClick =
    (wall: WallPosition) =>
    (e: ThreeEvent<MouseEvent>): void => {
      e.stopPropagation();
      // e.point is already world-space.
      onPlace(worldHitToPort(e.point, wall, room, mode, nextId()));
      invalidate();
    };

  return (
    <group name="VentPortPickPlanes">
      {wallPickPlanes(room).map((plane) => (
        <mesh
          key={plane.wall}
          position={plane.position}
          rotation={[0, plane.rotationY, 0]}
          onClick={handleClick(plane.wall)}
        >
          <planeGeometry args={plane.size} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      ))}
    </group>
  );
}

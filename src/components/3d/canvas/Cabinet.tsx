"use client";

import { type ThreeElements } from "@react-three/fiber";

import { type BatterySystemData } from "@/lib/3d/battery-system-schema";
import {
  ENCLOSURE_PANEL_OPACITY,
  ENCLOSURE_PANEL_RENDER_ORDER,
  EQUIPMENT_RACK_GROUP_ORDER,
} from "@/lib/3d/equipment-rack-geometry";

import Batteries from "./Batteries";
import Block from "./Block";
import CabinetDoors from "./details/CabinetDoors";
import CabinetTrim from "./details/CabinetTrim";
import Shelves from "./Shelves";

/** EBATT-617: the EBATT-613 enclosure recipe on a battery cabinet. On a Group the renderOrder orders the
 *  subtree together, so the cabinet draws before the room's translucent walls (renderOrder 0). A nested
 *  Group resets it: the CabinetDoors/CabinetTrim meshes (Presentation mode) keep order 0. */
export const SEE_THROUGH_GROUP_ORDER = EQUIPMENT_RACK_GROUP_ORDER;
/** EBATT-617: inside the cabinet the see-through walls draw after the shelves and blocks (renderOrder 0).
 *  They skip the depth write, so they tint the blocks already drawn instead of hiding them. */
export const SEE_THROUGH_WALL_ORDER = ENCLOSURE_PANEL_RENDER_ORDER;

type Vec3 = [number, number, number];

/** EBATT-617: a matte translucent wall that casts no shadow (spec D-5). A plain mesh, not a Block:
 *  Block.tsx:54 sets castShadow after the props spread, and Block's TransparentWhen rewrites the
 *  opacity on a behind/above edge. Opacity is shared with the EBATT-613 enclosure panels. */
export function SeeThroughWall({
  size,
  position,
  color,
}: {
  size: Vec3;
  position: Vec3;
  color: string;
}): React.ReactElement {
  return (
    <mesh
      position={position}
      renderOrder={SEE_THROUGH_WALL_ORDER}
      castShadow={false}
      receiveShadow={false}
    >
      <boxGeometry args={size} />
      <meshStandardMaterial
        color={color}
        roughness={1}
        metalness={0}
        transparent
        opacity={ENCLOSURE_PANEL_OPACITY}
        depthWrite={false}
      />
    </mesh>
  );
}

type CabinetProps = {
  data: BatterySystemData;
  color?: string;
  name?: string;
  targetBatteryCount?: number;
  /** EBATT-617: an overflow battery cabinet beside an equipment cabinet — its left, right and top
   *  walls render see-through. Omitted/false → exactly as today. */
  seeThrough?: boolean;
} & ThreeElements["group"];

export default function Cabinet({
  data,
  color = "#1b1b1d",
  name = "Cabinet",
  targetBatteryCount,
  seeThrough = false,
  ...props
}: CabinetProps): React.ReactElement {
  const { cabinet, rendering } = data;
  const side: Vec3 = [
    cabinet.wall_thickness,
    cabinet.height - cabinet.wall_thickness * 2,
    cabinet.depth - cabinet.wall_thickness,
  ];
  const left: Vec3 = [-rendering.cabinet_x_offset, 0, 0];
  const right: Vec3 = [rendering.cabinet_x_offset, 0, 0];
  const top: Vec3 = [cabinet.width, cabinet.wall_thickness, cabinet.depth];
  const topAt: Vec3 = [0, rendering.cabinet_y_offset, -cabinet.wall_thickness / 2];

  return (
    <group
      name={name}
      {...props}
      castShadow
      receiveShadow
      {...(seeThrough ? { renderOrder: SEE_THROUGH_GROUP_ORDER } : {})}
    >
      {/* Back wall */}
      <Block
        position={[
          0,
          0,
          -rendering.cabinet_z_offset - cabinet.wall_thickness / 2,
        ]}
        size={[
          cabinet.width,
          cabinet.height - cabinet.wall_thickness * 2,
          cabinet.wall_thickness,
        ]}
        family="cabinetShell"
        materialProps={{ color }}
        transparent={{ behind: 1 }}
      />

      {/* Left wall */}
      {seeThrough ? (
        <SeeThroughWall size={side} position={left} color={color} />
      ) : (
        <Block
          position={left}
          size={side}
          family="cabinetShell"
          materialProps={{ color }}
          transparent={{ behind: 1, above: 0.563741348 }}
        />
      )}

      {/* Right wall */}
      {seeThrough ? (
        <SeeThroughWall size={side} position={right} color={color} />
      ) : (
        <Block
          position={right}
          size={side}
          family="cabinetShell"
          materialProps={{ color }}
          transparent={{ behind: 3.3161255788, above: 0.563741348 }}
        />
      )}

      {/* Top */}
      {seeThrough ? (
        <SeeThroughWall size={top} position={topAt} color={color} />
      ) : (
        <Block
          position={topAt}
          size={top}
          family="cabinetShell"
          materialProps={{ color }}
          transparent={{ above: Math.PI / 9 }}
        />
      )}

      {/* Bottom */}
      <Block
        size={[cabinet.width, cabinet.wall_thickness, cabinet.depth]}
        position={[
          0,
          -rendering.cabinet_y_offset,
          -cabinet.wall_thickness / 2,
        ]}
        family="cabinetShell"
        materialProps={{ color }}
      />

      <Shelves data={data} />
      <Batteries data={data} targetBatteryCount={targetBatteryCount} />

      {/* EBATT-313: Presentation-mode details. Self-gated — in Engineering
          mode the detail components return null, so the tree above is
          unchanged. */}
      <CabinetDoors data={data} color={color} />
      <CabinetTrim data={data} color={color} />
    </group>
  );
}

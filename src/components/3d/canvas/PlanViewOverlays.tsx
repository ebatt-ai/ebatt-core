"use client";

import { Html } from "@react-three/drei";
import { Line } from "@react-three/drei/core/Line";
import { Text } from "@react-three/drei/core/Text";

import { STUDIO_HTML_Z_INDEX_RANGE } from "@/lib/3d/scene-labels";
import type { PositionedCabinet, SceneData } from "@/lib/3d/spatial-bridge";
import { planUnitTags } from "@/lib/3d/unit-tags";
import { sceneDoors, type Door } from "@/lib/3d/plan-doors";

/** Room dimensions in metres (length → world X, width → world Z, Y up). */
export type Room = { length: number; width: number; height: number };

/** Per-cabinet clearance margins in metres. */
export type Clearances = { rear: number; side: number };

/** A door on a named wall (mirrors src/lib/spatial/schemas.ts doorSchema). */
export { sceneDoors, type Door } from "@/lib/3d/plan-doors";

export interface PlanViewOverlaysProps {
  sceneData: SceneData;
}

// Glyphs sit just above the floor so they read cleanly in the orthographic
// plan camera without z-fighting the ground plane.
const GLYPH_Y = 0.02;
const LABEL_Y = 0.05;
/** Outward gap (m) from the room edge for the overall dimension lines. */
const DIM_OFFSET = 0.3;

const ROOM_DIM_COLOR = "#0f766e";
const CLEARANCE_COLOR = "#38bdf8";
const LABEL_COLOR = "#334155";
const DOOR_COLOR = "#b45309";
/** Gap (m) between a unit's top and its plan tag anchor (#1587). */
const TAG_LIFT_M = 0.05;
const TAG_STYLE = { pointerEvents: "none" } as const;
const TAG_CLASS = "bg-slate-800/90 text-white text-[10px] px-1.5 py-0.5 rounded font-medium whitespace-nowrap";

// --- Pure geometry helpers (unit-tested without rendering) -----------------

export interface ClearanceRect {
  /** Total rect width in metres (footprint width + 2·side). */
  width: number;
  /** Total rect depth in metres (footprint depth + 2·rear). */
  depth: number;
  /** Rect centre in world space (cabinet centre, on the floor). */
  center: [number, number, number];
  /** Y-axis rotation in radians (matches the cabinet). */
  rotation: number;
}

/** Clearance margins baked into a cabinet's processed data (already metres). */
export function cabinetClearances(cabinet: PositionedCabinet): Clearances {
  return {
    rear: cabinet.data.clearances.rear,
    side: cabinet.data.clearances.side,
  };
}

/**
 * Plan-view clearance envelope for one cabinet: its floor footprint
 * (width × depth, metres) grown by the side margin on both sides and the rear
 * margin front + back. v1 uses a symmetric envelope; asymmetric front/rear
 * access is deferred (matches the legacy /room-layout plan read at this fidelity).
 */
export function clearanceRect(
  cabinet: PositionedCabinet,
  clearances: Clearances,
): ClearanceRect {
  const footprintWidth = cabinet.data.cabinet.width;
  const footprintDepth = cabinet.data.cabinet.depth;
  return {
    width: footprintWidth + 2 * clearances.side,
    depth: footprintDepth + 2 * clearances.rear,
    center: [cabinet.position.x, GLYPH_Y, cabinet.position.z],
    rotation: cabinet.rotation,
  };
}

export interface WallLabelAnchors {
  north: [number, number, number];
  south: [number, number, number];
  east: [number, number, number];
  west: [number, number, number];
}

/**
 * World anchors for the N/S/E/W wall labels at the four room edges, room
 * centred at the origin. Mirrors vent-port-geometry's convention: north at
 * z = −width/2, south at z = +width/2, east at x = +length/2, west at
 * x = −length/2.
 */
export function wallLabelAnchors(room: Room): WallLabelAnchors {
  const halfL = room.length / 2;
  const halfW = room.width / 2;
  return {
    north: [0, LABEL_Y, -halfW],
    south: [0, LABEL_Y, halfW],
    east: [halfL, LABEL_Y, 0],
    west: [-halfL, LABEL_Y, 0],
  };
}

export interface DoorMarkerGeometry {
  /** Door centre in world space, on the floor. */
  center: [number, number, number];
  /** Door width in metres (extent along the wall). */
  width: number;
  /** Wall the door sits on. */
  wall: Door["wall"];
  /** True when the door runs along the X axis (north/south walls). */
  alongX: boolean;
}

/**
 * Flat door marker on the named wall edge. Reuses the same wall + offset
 * convention as vent ports (offset measured from the left/bottom corner).
 * Position only — swing/egress arcs are deferred (v2).
 */
export function doorMarker(door: Door, room: Room): DoorMarkerGeometry {
  const halfL = room.length / 2;
  const halfW = room.width / 2;
  const alongX = door.wall === "north" || door.wall === "south";
  let center: [number, number, number];
  switch (door.wall) {
    case "north":
      center = [door.offset - halfL, GLYPH_Y, -halfW];
      break;
    case "south":
      center = [door.offset - halfL, GLYPH_Y, halfW];
      break;
    case "east":
      center = [halfL, GLYPH_Y, halfW - door.offset];
      break;
    case "west":
      center = [-halfL, GLYPH_Y, halfW - door.offset];
      break;
  }
  return { center, width: door.width, wall: door.wall, alongX };
}

/** Unit-tag anchor: the unit centre, at or above the unit's top (an open rack's frame can exceed its
 *  template cabinet height), so the badge never projects behind the unit it names (#1587). */
export function planTagAnchor(cabinet: PositionedCabinet): [number, number, number] {
  const topM = Math.max(cabinet.data.cabinet.height, cabinet.rack?.frameHeightM ?? 0);
  return [cabinet.position.x, cabinet.position.y + topM + TAG_LIFT_M, cabinet.position.z];
}

// --- Component -------------------------------------------------------------

/**
 * Flat plan-view annotation group reproducing the legacy /room-layout
 * engineering read inside the 3D canvas: room overall dimension lines,
 * per-cabinet clearance rectangles, unit-tag Html badges (raw rack IDs outside
 * equipment scenes), N/S/E/W wall labels, and door markers. No second SVG
 * renderer; no per-frame work (declarative, no useFrame) so it satisfies the
 * 60 fps NFR. Mounted by Stage.tsx only when
 * the orthographic `plan` camera preset is active.
 */
export default function PlanViewOverlays({
  sceneData,
}: PlanViewOverlaysProps): React.ReactElement {
  const room = sceneData.room;
  const halfL = room.length / 2;
  const halfW = room.width / 2;
  const anchors = wallLabelAnchors(room);
  const doors = sceneDoors(sceneData);
  const tags = planUnitTags(sceneData.cabinets);

  return (
    <group name="PlanViewOverlays">
      {/* Room overall dimension lines. F1 fallback: plain Line + Text rather
          than DimensionAnnotation, which self-orients to the camera via
          useFrame/useSpring (getAnnotationRotation depends on the live camera
          position) and so cannot compose as a flat, fixed plan annotation —
          and its per-frame work would violate the 60 fps NFR. */}
      <Line
        points={[
          [-halfL, GLYPH_Y, halfW + DIM_OFFSET],
          [halfL, GLYPH_Y, halfW + DIM_OFFSET],
        ]}
        color={ROOM_DIM_COLOR}
        lineWidth={1}
      />
      <Text
        position={[0, LABEL_Y, halfW + DIM_OFFSET + 0.2]}
        fontSize={0.3}
        color={ROOM_DIM_COLOR}
        anchorX="center"
        anchorY="middle"
        rotation={[-Math.PI / 2, 0, 0]}
      >
        {`${room.length.toFixed(2)} m`}
      </Text>
      <Line
        points={[
          [-halfL - DIM_OFFSET, GLYPH_Y, -halfW],
          [-halfL - DIM_OFFSET, GLYPH_Y, halfW],
        ]}
        color={ROOM_DIM_COLOR}
        lineWidth={1}
      />
      <Text
        position={[-halfL - DIM_OFFSET - 0.2, LABEL_Y, 0]}
        fontSize={0.3}
        color={ROOM_DIM_COLOR}
        anchorX="center"
        anchorY="middle"
        rotation={[-Math.PI / 2, 0, Math.PI / 2]}
      >
        {`${room.width.toFixed(2)} m`}
      </Text>

      {/* Per-cabinet translucent clearance rectangles, flat on the floor. */}
      {sceneData.cabinets.map((cabinet) => {
        const rect = clearanceRect(cabinet, cabinetClearances(cabinet));
        return (
          <group
            key={`clearance-${cabinet.rackId}`}
            position={rect.center}
            rotation={[0, rect.rotation, 0]}
          >
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[rect.width, rect.depth]} />
              <meshBasicMaterial
                color={CLEARANCE_COLOR}
                transparent
                opacity={0.18}
              />
            </mesh>
          </group>
        );
      })}

      {/* Unit tags as Html badges over each unit, never depth-occluded by it (#1587): raw rackId
          outside equipment scenes; BC-k / BR-k beside the EQ-1 cabinet (EBATT-626 A1). */}
      {sceneData.cabinets.map((cabinet, i) =>
        tags[i] === null ? null : (
          <Html key={`rack-${cabinet.rackId}`} position={planTagAnchor(cabinet)} center style={TAG_STYLE}
            zIndexRange={STUDIO_HTML_Z_INDEX_RANGE}>
            <div data-testid="plan-unit-tag" className={TAG_CLASS}>{tags[i]}</div>
          </Html>
        ),
      )}

      {/* N/S/E/W wall labels anchored to the four room edges. */}
      {(["north", "south", "east", "west"] as const).map((wall) => (
        <Text
          key={`wall-${wall}`}
          position={anchors[wall]}
          fontSize={0.35}
          color={LABEL_COLOR}
          anchorX="center"
          anchorY="middle"
          rotation={[-Math.PI / 2, 0, 0]}
        >
          {wall[0].toUpperCase()}
        </Text>
      ))}

      {/* Door marker(s) — position only; absent when the scene carries no doors. */}
      {doors.map((door, i) => {
        const marker = doorMarker(door, room);
        const w = marker.alongX ? marker.width : 0.1;
        const d = marker.alongX ? 0.1 : marker.width;
        return (
          <mesh
            key={`door-${door.wall}-${i}`}
            position={marker.center}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <planeGeometry args={[w, d]} />
            <meshBasicMaterial color={DOOR_COLOR} transparent opacity={0.8} />
          </mesh>
        );
      })}
    </group>
  );
}

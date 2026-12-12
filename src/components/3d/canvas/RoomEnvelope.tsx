"use client";

import { Text } from "@react-three/drei/core/Text";
import { FrontSide } from "three";

import type { FloorTint } from "@/lib/3d/floor-tint";
import { ROOM_FLOOR_NAME } from "@/lib/3d/measurement";
import { useQualityMode } from "./QualityModeContext";

type RoomEnvelopeProps = {
  length: number;
  width: number;
  height: number;
  /** #1629: the clearance-rule tint (Stage: floorTint). Absent ⇒ today's uniform inset and no band. */
  tint?: FloorTint;
};

const FLOOR_COLOR = "#1e293b";
// Presentation floor — sealed-concrete read (spec §5-Sprint-5).
const FLOOR_PRESENTATION_ROUGHNESS = 0.45;
const FLOOR_PRESENTATION_METALNESS = 0.1;
const FLOOR_PRESENTATION_ENV_MAP_INTENSITY = 0.6;
// Engineering floor — three.js MeshStandardMaterial defaults, pinned explicitly
// (verified against installed three 0.175.0) so both toggle directions are deterministic.
const FLOOR_ENGINEERING_ROUGHNESS = 1;
const FLOOR_ENGINEERING_METALNESS = 0;
const FLOOR_ENGINEERING_ENV_MAP_INTENSITY = 1;
const WALL_COLOR = "#334155";
const WALL_OPACITY = 0.15;
const CLEARANCE_COLOR = "#22c55e";
const CLEARANCE_OPACITY = 0.08;
// #1629: enclosed-unit front bands sit above the inset (0.001) so a mixed scene's band does not z-fight it.
const BAND_Y = 0.002;
const DEFAULT_TINT: FloorTint = { inset: true, bands: [] };
const IEEE_484_WORKING_SPACE = 0.914;
const LABEL_SIZE = 0.3;
const LABEL_COLOR = "#94a3b8";

export default function RoomEnvelope({
  length,
  width,
  height,
  tint = DEFAULT_TINT,
}: RoomEnvelopeProps): React.ReactElement {
  const presentation = useQualityMode() === "presentation";
  const halfL = length / 2;
  const halfW = width / 2;
  const halfH = height / 2;

  const inset = IEEE_484_WORKING_SPACE;
  const innerL = Math.max(0, length - 2 * inset);
  const innerW = Math.max(0, width - 2 * inset);

  return (
    <group name="RoomEnvelope" userData={{ exportRotation: "identity" }}>
      {/* Floor — named for the measure-tool pick whitelist (EBATT-310 §2.4).
          The clearance inset and band meshes below stay anonymous by design: clicks
          on them scan past to this named floor (scan-past-reject). */}
      <mesh
        name={ROOM_FLOOR_NAME}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.001, 0]}
        receiveShadow
      >
        <planeGeometry args={[length, width]} />
        <meshStandardMaterial
          color={FLOOR_COLOR}
          roughness={
            presentation ? FLOOR_PRESENTATION_ROUGHNESS : FLOOR_ENGINEERING_ROUGHNESS
          }
          metalness={
            presentation ? FLOOR_PRESENTATION_METALNESS : FLOOR_ENGINEERING_METALNESS
          }
          envMapIntensity={
            presentation
              ? FLOOR_PRESENTATION_ENV_MAP_INTENSITY
              : FLOOR_ENGINEERING_ENV_MAP_INTENSITY
          }
        />
      </mesh>

      {/* Clearance zone inset floor: drawn only for open-rule units (#1629) */}
      {tint.inset && innerL > 0 && innerW > 0 && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.001, 0]}>
          <planeGeometry args={[innerL, innerW]} />
          <meshStandardMaterial
            color={CLEARANCE_COLOR}
            transparent
            opacity={CLEARANCE_OPACITY}
          />
        </mesh>
      )}

      {/* #1629: each enclosed unit's front working space, the region the drawing hatches. No label. */}
      {tint.bands.map((b, i) => (
        <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[b.x, BAND_Y, b.z]}>
          <planeGeometry args={[b.width, b.depth]} />
          <meshStandardMaterial
            color={CLEARANCE_COLOR}
            transparent
            opacity={CLEARANCE_OPACITY}
            depthWrite={false}
          />
        </mesh>
      ))}

      {/* North wall (far, -Z) */}
      <mesh position={[0, halfH, -halfW]}>
        <planeGeometry args={[length, height]} />
        <meshStandardMaterial
          color={WALL_COLOR}
          transparent
          opacity={WALL_OPACITY}
          side={2}
        />
      </mesh>

      {/* South wall (near, +Z) */}
      <mesh position={[0, halfH, halfW]} rotation={[0, Math.PI, 0]}>
        <planeGeometry args={[length, height]} />
        <meshStandardMaterial
          color={WALL_COLOR}
          transparent
          opacity={WALL_OPACITY}
          side={2}
        />
      </mesh>

      {/* East wall (+X) */}
      <mesh position={[halfL, halfH, 0]} rotation={[0, -Math.PI / 2, 0]}>
        <planeGeometry args={[width, height]} />
        <meshStandardMaterial
          color={WALL_COLOR}
          transparent
          opacity={WALL_OPACITY}
          side={2}
        />
      </mesh>

      {/* West wall (-X) */}
      <mesh position={[-halfL, halfH, 0]} rotation={[0, Math.PI / 2, 0]}>
        <planeGeometry args={[width, height]} />
        <meshStandardMaterial
          color={WALL_COLOR}
          transparent
          opacity={WALL_OPACITY}
          side={2}
        />
      </mesh>

      {/* Wall labels: front side only (#1436). Each faces into the room, so from outside it is
          back-facing and culled, instead of drawn mirrored over the opposite wall's label. */}
      <Text
        position={[0, halfH, -halfW + 0.05]}
        fontSize={LABEL_SIZE}
        color={LABEL_COLOR}
        anchorX="center"
        anchorY="middle"
        material-side={FrontSide}
      >
        N
      </Text>
      <Text
        position={[0, halfH, halfW - 0.05]}
        fontSize={LABEL_SIZE}
        color={LABEL_COLOR}
        anchorX="center"
        anchorY="middle"
        material-side={FrontSide}
        rotation={[0, Math.PI, 0]}
      >
        S
      </Text>
      <Text
        position={[halfL - 0.05, halfH, 0]}
        fontSize={LABEL_SIZE}
        color={LABEL_COLOR}
        anchorX="center"
        anchorY="middle"
        material-side={FrontSide}
        rotation={[0, -Math.PI / 2, 0]}
      >
        E
      </Text>
      <Text
        position={[-halfL + 0.05, halfH, 0]}
        fontSize={LABEL_SIZE}
        color={LABEL_COLOR}
        anchorX="center"
        anchorY="middle"
        material-side={FrontSide}
        rotation={[0, Math.PI / 2, 0]}
      >
        W
      </Text>
    </group>
  );
}

"use client";

/**
 * EBATT-313 Sprint 3 — presentation-gated cabinet doors + handles (spec §4.3).
 * Geometry comes from the pure doorPanels() model (detail-scene.ts). The
 * quality gate is the FIRST statement, so in Engineering mode nothing mounts:
 * no Detailed node, no mesh, no material (the P01 invariance contract).
 */
import { Detailed } from "@react-three/drei/core/Detailed";

import { type BatterySystemData } from "@/lib/3d/battery-system-schema";
import { DETAIL_SCENE, doorPanels } from "@/lib/3d/detail-scene";

import Block from "../Block";
import { useQualityMode } from "../QualityModeContext";

type CabinetDoorsProps = {
  data: BatterySystemData;
  color: string;
};

export default function CabinetDoors({
  data,
  color,
}: CabinetDoorsProps): React.ReactElement | null {
  const mode = useQualityMode();
  if (mode !== "presentation") return null; // Engineering invariance

  const { cabinet, rendering } = data;
  const panels = doorPanels(cabinet.door_config, cabinet.width);
  if (panels.length === 0) return null; // front_access: no dead LOD node (D3)

  const plinth = cabinet.plinth_height ?? 0;
  const doorH = cabinet.height - plinth; // door seated on the plinth band
  const yCenter = plinth / 2; // spans [−H/2+plinth, +H/2] → center plinth/2
  // D1: front hinge line on the walls' front plane, the closed panel body
  // (thickness wall_thickness) proud of it — a face-mounted door. front_rear's
  // closed rear leaf sits REAR_DOOR_PROUD_M behind the back wall's outer
  // surface (−(z_offset + wall)) to avoid z-fighting.
  const frontZ = rendering.cabinet_z_offset + cabinet.wall_thickness / 2;
  const rearZ = -(rendering.cabinet_z_offset + 1.5 * cabinet.wall_thickness +
    DETAIL_SCENE.REAR_DOOR_PROUD_M);

  return (
    <Detailed distances={[0, DETAIL_SCENE.TRIM_LOD_DISTANCE_M]}>
      <group>
        {panels.map((p) => (
          <group
            key={`${p.face}-${p.hingeX}`}
            position={[p.hingeX, yCenter, p.face === "front" ? frontZ : rearZ]}
            rotation={[0, p.openRad, 0]}
          >
            <Block
              position={[p.spanM / 2, 0, 0]}
              size={[Math.abs(p.spanM), doorH, cabinet.wall_thickness]}
              family="cabinetShell"
              materialProps={{ color }}
            />
            {/* D2: handle rides the leaf, 2×HANDLE_W_M in from the free edge,
                on the panel's outer face (+Z front leaves, −Z rear leaf).
                Dark hardware via the existing PLINTH_COLOR — the spec defines
                no HANDLE_COLOR and detail-scene.ts is frozen. */}
            <Block
              position={[
                p.spanM - Math.sign(p.spanM) * 2 * DETAIL_SCENE.HANDLE_W_M,
                0,
                (p.face === "front" ? 1 : -1) *
                  (cabinet.wall_thickness / 2 + DETAIL_SCENE.HANDLE_D_M / 2),
              ]}
              size={[DETAIL_SCENE.HANDLE_W_M, DETAIL_SCENE.HANDLE_H_M,
                DETAIL_SCENE.HANDLE_D_M]}
              family="cabinetShell"
              materialProps={{ color: DETAIL_SCENE.PLINTH_COLOR }}
            />
          </group>
        ))}
      </group>
      {/* far LOD level: empty */}
      <group />
    </Detailed>
  );
}

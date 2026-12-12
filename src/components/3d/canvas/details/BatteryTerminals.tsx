"use client";

/** EBATT-313 Sprint 5 — presentation-gated instanced battery terminals +
 *  intercell links, box-cabinet path (spec §4.3/§5-Sprint-5). Pure
 *  detail-scene geometry; 2 Instances per cabinet at any battery count.
 *  The quality gate is the FIRST statement — Engineering invariance. */
import { Detailed } from "@react-three/drei/core/Detailed";
import { Instance, Instances } from "@react-three/drei/core/Instances";

import {
  DETAIL_SCENE,
  terminalLocalOffsets,
  type LinkSegment,
} from "@/lib/3d/detail-scene";
import { resolveMaterialProps } from "@/lib/3d/material-presets";

import { useQualityMode } from "../QualityModeContext";

/** D6 — low-poly posts: 12 radial segments suffice at the 8 mm radius. */
const TERMINAL_RADIAL_SEGMENTS = 12;

type BatteryTerminalsProps = {
  centers: { x: number; y: number; z: number }[];
  batteryM: { width: number; height: number; depth: number };
  links: LinkSegment[];
};

export default function BatteryTerminals({
  centers,
  batteryM,
  links,
}: BatteryTerminalsProps): React.ReactElement | null {
  const mode = useQualityMode();
  if (mode !== "presentation") return null; // Engineering invariance
  if (centers.length === 0) return null; // D3: no dead LOD node

  const offsets = terminalLocalOffsets(batteryM);
  return (
    <Detailed distances={[0, DETAIL_SCENE.TERMINAL_LOD_DISTANCE_M]}>
      <group>
        <Instances limit={2 * centers.length}>
          <cylinderGeometry args={[DETAIL_SCENE.TERMINAL_RADIUS_M,
            DETAIL_SCENE.TERMINAL_RADIUS_M, DETAIL_SCENE.TERMINAL_HEIGHT_M,
            TERMINAL_RADIAL_SEGMENTS]} />
          <meshStandardMaterial {...resolveMaterialProps(mode, "rackFrame",
            { color: DETAIL_SCENE.TERMINAL_COLOR })} />
          {centers.flatMap((c, i) =>
            offsets.map((o, j) => (
              <Instance key={`${i}-${j}`}
                position={[c.x + o.x, c.y + o.y, c.z + o.z]} />
            )),
          )}
        </Instances>
        {links.length > 0 && (
          // D3: no empty Instances (single-column layouts have no links).
          // D5: one shared unit-length box, per-instance X scale = lengthM.
          <Instances limit={links.length}>
            <boxGeometry args={[1, DETAIL_SCENE.LINK_SECTION_M,
              DETAIL_SCENE.LINK_SECTION_M]} />
            <meshStandardMaterial {...resolveMaterialProps(mode, "rackFrame",
              { color: DETAIL_SCENE.LINK_COLOR })} />
            {links.map((s) => (
              <Instance key={`${s.x}:${s.y}:${s.z}`} position={[s.x, s.y, s.z]}
                scale={[s.lengthM, 1, 1]} />
            ))}
          </Instances>
        )}
      </group>
      {/* far LOD level: empty */}
      <group />
    </Detailed>
  );
}

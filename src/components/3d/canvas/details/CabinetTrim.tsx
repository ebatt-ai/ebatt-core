"use client";

/**
 * EBATT-313 Sprint 4 — presentation-gated plinth band + vent grille
 * (spec §4.3/§5-Sprint-4). Geometry from the pure detail-scene model.
 * The quality gate is the FIRST statement — Engineering invariance.
 */
import { Detailed } from "@react-three/drei/core/Detailed";
import { Instance, Instances } from "@react-three/drei/core/Instances";

import { type BatterySystemData } from "@/lib/3d/battery-system-schema";
import { DETAIL_SCENE, grilleSlatYs } from "@/lib/3d/detail-scene";
import { resolveMaterialProps } from "@/lib/3d/material-presets";

import Block from "../Block";
import { useQualityMode } from "../QualityModeContext";

/** D5 — R1 hardening (security residual carried since Sprint 2): bound the
 *  slat instance count so an extreme catalog top_vent_height cannot allocate
 *  an unbounded array/instance buffer. Tallest catalog cabinets (~2.6 m)
 *  yield ≤ 130 slats at the 0.02 m pitch; 200 clears any real value. */
export const MAX_GRILLE_SLATS = 200;

type CabinetTrimProps = {
  data: BatterySystemData;
  color: string;
};

export default function CabinetTrim({
  data,
  color,
}: CabinetTrimProps): React.ReactElement | null {
  const mode = useQualityMode();
  if (mode !== "presentation") return null; // Engineering invariance

  const { cabinet, rendering } = data;
  const plinth = cabinet.plinth_height ?? 0;
  const vent = cabinet.top_vent_height ?? 0;
  const slatYs = grilleSlatYs(vent).slice(0, MAX_GRILLE_SLATS); // D5
  if (plinth <= 0 && slatYs.length === 0) return null; // D4: no dead LOD node

  const inset = DETAIL_SCENE.PLINTH_INSET_M;
  // D2: slats span the top vent band of the front opening, proud of the
  // door hinge plane (CabinetDoors' frontZ) by GRILLE_PROUD_M.
  const bandBottomY = cabinet.height / 2 - vent;
  const slatZ = rendering.cabinet_z_offset + cabinet.wall_thickness / 2 +
    DETAIL_SCENE.GRILLE_PROUD_M;

  return (
    <Detailed distances={[0, DETAIL_SCENE.TRIM_LOD_DISTANCE_M]}>
      <group>
        {plinth > 0 && (
          // D1: bottom flush with the cabinet's true bottom face; z-center
          // aligned with the Bottom wall Block so the inset band nests
          // inside the cabinet footprint.
          <Block
            position={[0, -cabinet.height / 2 + plinth / 2,
              -cabinet.wall_thickness / 2]}
            size={[cabinet.width - 2 * inset, plinth,
              cabinet.depth - 2 * inset]}
            family="cabinetShell"
            materialProps={{ color: DETAIL_SCENE.PLINTH_COLOR }}
          />
        )}
        {slatYs.length > 0 && (
          // D3: shell-color slats — presets spread onto the Instances' own
          // material per spec §1.4 (ONE draw call regardless of slat count).
          <Instances limit={slatYs.length}>
            <boxGeometry args={[cabinet.width - 2 * inset,
              DETAIL_SCENE.GRILLE_SLAT_H_M, DETAIL_SCENE.GRILLE_SLAT_H_M]} />
            <meshStandardMaterial
              {...resolveMaterialProps(mode, "cabinetShell", { color })} />
            {slatYs.map((y) => (
              <Instance key={y} position={[0, bandBottomY + y, slatZ]} />
            ))}
          </Instances>
        )}
      </group>
      {/* far LOD level: empty */}
      <group />
    </Detailed>
  );
}

/** EBATT-313 Sprint 2 — detail-scene rendering model (spec §4.2, §5-Sprint-2):
 *  pure geometry for the procedural detail meshes; no React/R3F/three imports.
 *  Constants are rendering-model values (visual judgement, NOT engineering
 *  data) — the RACK_SCENE posture (rack-scene-bridge.ts L17–18) applies. */
import type { CabinetDoorConfig } from "@/lib/cabinets/types";

export const DETAIL_SCENE = {
  /** LOD cutoffs: camera distance beyond which the level drops to empty. */
  TRIM_LOD_DISTANCE_M: 15,      // doors, handles, plinth, grille
  TERMINAL_LOD_DISTANCE_M: 8,   // terminal posts + intercell links
  /** Doors render open so the interior stays visible (§2). ~100°. */
  DOOR_OPEN_ANGLE_RAD: 1.745,
  /** Rear (front_rear) door renders closed, this far proud of the back wall. */
  REAR_DOOR_PROUD_M: 0.002,
  HANDLE_W_M: 0.02, HANDLE_H_M: 0.12, HANDLE_D_M: 0.02,
  PLINTH_INSET_M: 0.01,
  GRILLE_SLAT_H_M: 0.008, GRILLE_SLAT_PITCH_M: 0.02, GRILLE_PROUD_M: 0.002,
  TERMINAL_RADIUS_M: 0.008, TERMINAL_HEIGHT_M: 0.018,
  /** Terminal posts sit at ±TERMINAL_SPREAD × batteryWidth/2 along X,
   *  inset TERMINAL_FACE_INSET × batteryDepth/2 from the +Z terminal face. */
  TERMINAL_SPREAD: 0.55, TERMINAL_FACE_INSET: 0.35,
  LINK_SECTION_M: 0.012,
  TERMINAL_COLOR: "#9a9aa0", LINK_COLOR: "#b87333", PLINTH_COLOR: "#101012",
} as const;

export interface DoorPanelSpec {
  face: "front" | "rear";
  /** Hinge at the panel's outer vertical edge, cabinet-local X (m). */
  hingeX: number;
  /** Signed panel width: panel extends from hingeX toward +X (positive) or −X. */
  spanM: number;
  /** Open angle (rad) applied about Y at the hinge; 0 = closed. */
  openRad: number;
}

/** Panels for a door config. undefined → "single_front" (rendering-model
 *  default for legacy/custom templates, disclosed §2). front_access → [].
 *  Swing (plan D2): panels open outward toward +Z — under three.js R_y(θ)
 *  a −X-span panel needs +θ, a +X-span panel −θ. */
export function doorPanels(
  config: CabinetDoorConfig | undefined, widthM: number,
): DoorPanelSpec[] {
  const theta = DETAIL_SCENE.DOOR_OPEN_ANGLE_RAD;
  const singleFront: DoorPanelSpec = {
    face: "front", hingeX: widthM / 2, spanM: -widthM, openRad: theta,
  };
  switch (config ?? "single_front") {
    case "single_front":
      return [singleFront];
    case "double_front":
      return [
        { face: "front", hingeX: -widthM / 2, spanM: widthM / 2, openRad: -theta },
        { face: "front", hingeX: widthM / 2, spanM: -widthM / 2, openRad: theta },
      ];
    case "front_rear":
      return [singleFront, { face: "rear", hingeX: widthM / 2, spanM: -widthM, openRad: 0 }];
    case "front_access":
      return [];
  }
}

/** Slat center heights (local Y, from band bottom) filling a vent band.
 *  Centered ladder (plan D3): n = floor(band/pitch), first + last = band;
 *  non-finite, zero, or sub-pitch bands yield no slats. */
export function grilleSlatYs(bandHeightM: number): number[] {
  const pitch = DETAIL_SCENE.GRILLE_SLAT_PITCH_M;
  const n = Math.floor(bandHeightM / pitch);
  if (!Number.isFinite(n) || n < 1) return [];
  const first = (bandHeightM - (n - 1) * pitch) / 2;
  return Array.from({ length: n }, (_, i) => first + i * pitch);
}

/** Two terminal-post centers in battery-local space (top face, +Z side).
 *  z = (TERMINAL_FACE_INSET × depth)/2 from the battery center — the
 *  normative intercellLinks reading (plan D1); link/post coincidence is
 *  test-pinned so the two functions cannot drift apart silently. */
export function terminalLocalOffsets(
  batteryM: { width: number; height: number; depth: number },
): [{ x: number; y: number; z: number }, { x: number; y: number; z: number }] {
  const x = (DETAIL_SCENE.TERMINAL_SPREAD * batteryM.width) / 2;
  const y = batteryM.height / 2 + DETAIL_SCENE.TERMINAL_HEIGHT_M / 2;
  const z = (DETAIL_SCENE.TERMINAL_FACE_INSET * batteryM.depth) / 2;
  return [{ x: -x, y, z }, { x, y, z }];
}

export interface LinkSegment { x: number; y: number; z: number; lengthM: number }

/** Bars bridging adjacent same-row batteries. Rows are groups with equal
 *  (y, z) (1e-6 tolerance) sorted by x; one link per adjacent pair, spanning
 *  the two facing terminal posts. Pure — both render paths share it. */
export function intercellLinks(
  centers: { x: number; y: number; z: number }[],
  batteryM: { width: number; height: number; depth: number },
): LinkSegment[] {
  const EPS = 1e-6;
  const rows = new Map<string, { x: number; y: number; z: number }[]>();
  for (const c of centers) {
    const key = `${Math.round(c.y / EPS)}:${Math.round(c.z / EPS)}`;
    (rows.get(key) ?? rows.set(key, []).get(key)!).push(c);
  }
  const postY = batteryM.height / 2 + DETAIL_SCENE.TERMINAL_HEIGHT_M / 2;
  const postSpread = (DETAIL_SCENE.TERMINAL_SPREAD * batteryM.width) / 2;
  const links: LinkSegment[] = [];
  for (const row of rows.values()) {
    row.sort((a, b) => a.x - b.x);
    for (let i = 0; i + 1 < row.length; i++) {
      const a = row[i], b = row[i + 1];
      const from = a.x + postSpread, to = b.x - postSpread;
      links.push({
        x: (from + to) / 2, y: a.y + postY,
        z: a.z + (DETAIL_SCENE.TERMINAL_FACE_INSET * batteryM.depth) / 2,
        lengthM: to - from,
      });
    }
  }
  return links;
}

/**
 * Camera preset definitions for engineering views of the battery room.
 * Pure math — no Three.js imports.
 */

import type { SceneData } from "./scene-types";

/** The equipment rack "Front elevation" frames (EBATT-597; plan §R7). */
export type SceneFocus = {
  center: [number, number, number];
  widthM: number;
  heightM: number;
  /** EBATT-609: rack-local Z extent (front to back), for the Rack 3D box fit. */
  depthM: number;
  /** Radians. The rack front (rack-local +Z, EquipmentRack.tsx) faces world (sin r, 0, cos r). */
  rotation: number;
};

export type SceneBounds = {
  length: number;
  width: number;
  height: number;
  /** Present iff the scene holds an equipment rack (sceneBoundsFor). */
  focus?: SceneFocus;
};

export type CameraPreset = {
  name: string;
  label: string;
  getPosition: (bounds: SceneBounds) => [number, number, number];
  getTarget: (bounds: SceneBounds) => [number, number, number];
  orthographic: boolean;
};

const PADDING_FACTOR = 1.5;

export const CAMERA_PRESETS: CameraPreset[] = [
  {
    name: "plan",
    label: "Plan",
    orthographic: true,
    getPosition: (b) => {
      const dist = Math.max(b.length, b.width, b.height) * PADDING_FACTOR;
      return [0, dist, 0];
    },
    getTarget: () => [0, 0, 0],
  },
  {
    name: "front",
    label: "Front",
    orthographic: true,
    getPosition: (b) => {
      const dist = Math.max(b.length, b.width) * PADDING_FACTOR;
      return [0, b.height / 2, dist];
    },
    getTarget: (b) => [0, b.height / 2, 0],
  },
  {
    name: "side",
    label: "Side",
    orthographic: true,
    getPosition: (b) => {
      const dist = Math.max(b.length, b.width) * PADDING_FACTOR;
      return [dist, b.height / 2, 0];
    },
    getTarget: (b) => [0, b.height / 2, 0],
  },
  {
    name: "isometric",
    label: "Iso",
    orthographic: false,
    getPosition: (b) => {
      const d = Math.max(b.length, b.width, b.height);
      return [d, d, d];
    },
    getTarget: (b) => [0, b.height / 2, 0],
  },
  {
    name: "section",
    label: "Section",
    orthographic: true,
    getPosition: (b) => {
      const dist = Math.max(b.length, b.width) * PADDING_FACTOR;
      return [dist, b.height / 2, 0];
    },
    getTarget: (b) => [0, b.height / 2, 0],
  },
];

/** Preset name of "Front elevation" (ADR-025). */
export const FRONT_ELEVATION = "front-elevation";
/** Frame = rack bbox × 1.1 (plan §R7): the rack fills 1/1.1 ≈ 91 % of the limiting axis. */
export const FRONT_ELEVATION_PADDING = 1.1;
/** Ortho zoom ceiling while Front elevation is active (Stage, Sprint 5). The 0.583 m wall body
 *  needs ≈ 1,250 at 800 px, above the 500 Stage allows room views. */
export const FRONT_ELEVATION_MAX_ZOOM = 5000;

/** Square-on to the rack front. Without a focus it is exactly the "front" pose. */
export const FRONT_ELEVATION_PRESET: CameraPreset = {
  name: FRONT_ELEVATION,
  label: "Front elevation",
  orthographic: true,
  getPosition: (b) => {
    const dist = Math.max(b.length, b.width) * PADDING_FACTOR;
    if (!b.focus) return [0, b.height / 2, dist];
    const [cx, cy, cz] = b.focus.center;
    return [cx + Math.sin(b.focus.rotation) * dist, cy, cz + Math.cos(b.focus.rotation) * dist];
  },
  getTarget: (b) => (b.focus ? b.focus.center : [0, b.height / 2, 0]),
};

/** Preset name of "Rack 3D" (EBATT-609): perspective, front-left 3/4, framed on the equipment rack. */
export const RACK_3D = "rack-3d";
/** Judgement (plan RACK3D): 35° toward the viewer's left (rack-local −X) of the rack front normal. */
export const RACK_3D_AZIMUTH_RAD = (35 * Math.PI) / 180;
/** Judgement (plan RACK3D): 20° above the horizontal. */
export const RACK_3D_ELEVATION_RAD = (20 * Math.PI) / 180;
/** Frame = rack bbox × 1.15: every bbox corner lands within 1/1.15 ≈ 87 % of the half-frame. */
export const RACK_3D_MARGIN = 1.15;
/** BatterySceneCanvas PERSP_DEFAULTS fov and the ADR-035 1280 × 800 frame: what getPosition assumes
 *  without a live camera. applyPreset refits with the camera's own fov and aspect. */
const RACK_3D_DEFAULT_VIEW = { fovDeg: 50, aspect: 1280 / 800 } as const;

type Vec3 = [number, number, number];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Unit vector from the rack centre to the Rack 3D camera, in world axes. */
export function rack3dDirection(rotation: number): Vec3 {
  const a = rotation - RACK_3D_AZIMUTH_RAD;
  const c = Math.cos(RACK_3D_ELEVATION_RAD);
  return [c * Math.sin(a), Math.sin(RACK_3D_ELEVATION_RAD), c * Math.cos(a)];
}

/** Aimed at the focus centre, backed off along rack3dDirection until all eight rack bbox corners sit
 *  inside the frustum shrunk by RACK_3D_MARGIN, for this vertical fov (degrees) and aspect. */
export function rack3dPose(
  focus: SceneFocus, fovDeg: number, aspect: number,
): { position: Vec3; target: Vec3 } {
  const u = rack3dDirection(focus.rotation);
  const h = Math.hypot(u[0], u[2]);
  const right: Vec3 = [u[2] / h, 0, -u[0] / h];
  const up: Vec3 = [(-u[0] * u[1]) / h, h, (-u[2] * u[1]) / h];
  const tanV = Math.tan((fovDeg * Math.PI) / 360);
  const tanH = tanV * aspect;
  const [c, s] = [Math.cos(focus.rotation), Math.sin(focus.rotation)];
  let dist = 0;
  for (const lx of [-focus.widthM / 2, focus.widthM / 2]) {
    for (const ly of [-focus.heightM / 2, focus.heightM / 2]) {
      for (const lz of [-focus.depthM / 2, focus.depthM / 2]) {
        const p: Vec3 = [lx * c + lz * s, ly, -lx * s + lz * c];
        const near = dot(p, u);
        dist = Math.max(
          dist,
          near + (RACK_3D_MARGIN * Math.abs(dot(p, right))) / tanH,
          near + (RACK_3D_MARGIN * Math.abs(dot(p, up))) / tanV,
        );
      }
    }
  }
  const [cx, cy, cz] = focus.center;
  return { position: [cx + u[0] * dist, cy + u[1] * dist, cz + u[2] * dist], target: focus.center };
}

/** Perspective 3/4 on the rack. Without a focus it is exactly the "isometric" pose. */
export const RACK_3D_PRESET: CameraPreset = {
  name: RACK_3D,
  label: "Rack 3D",
  orthographic: false,
  getPosition: (b) => {
    if (b.focus) return rack3dPose(b.focus, RACK_3D_DEFAULT_VIEW.fovDeg, RACK_3D_DEFAULT_VIEW.aspect).position;
    const d = Math.max(b.length, b.width, b.height);
    return [d, d, d];
  },
  getTarget: (b) => (b.focus ? b.focus.center : [0, b.height / 2, 0]),
};

/** Looks a preset up by name: the five room presets, Front elevation and Rack 3D. */
export function getPresetByName(name: string): CameraPreset | undefined {
  return [...CAMERA_PRESETS, FRONT_ELEVATION_PRESET, RACK_3D_PRESET].find((p) => p.name === name);
}

/** Scene → preset bounds: the room, plus the equipment rack's focus. Returns `scene.room`
 *  itself for every other scene (identity keeps SceneController's effect deps stable). */
export function sceneBoundsFor(scene: SceneData): SceneBounds {
  const unit = scene.cabinets.find((c) => c.kind === "equipmentRack");
  if (unit?.kind !== "equipmentRack") return scene.room;
  const { widthM, heightM, depthM } = unit.elevation;
  const { x, y, z } = unit.position;
  return { ...scene.room, focus: { center: [x, y + heightM / 2, z], widthM, heightM, depthM, rotation: unit.rotation } };
}

/** Toolbar and invariant preset list: Front elevation and Rack 3D only when there is a rack to frame. */
export function presetsFor(bounds: SceneBounds | null): readonly CameraPreset[] {
  return bounds?.focus ? [...CAMERA_PRESETS, FRONT_ELEVATION_PRESET, RACK_3D_PRESET] : CAMERA_PRESETS;
}

/** The rack frame (m) and padding the ortho zoom fits; null unless Front elevation has a focus. */
export function elevationFrame(
  preset: CameraPreset, b: SceneBounds,
): { width: number; height: number; padding: number } | null {
  if (preset.name !== FRONT_ELEVATION || !b.focus) return null;
  return { width: b.focus.widthM, height: b.focus.heightM, padding: FRONT_ELEVATION_PADDING };
}

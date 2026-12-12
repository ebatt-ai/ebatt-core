/**
 * Camera-preset application (EBATT-600, #1436). Moved out of SceneController.tsx so the unit test
 * and the §8.A probe can drive it with fake and real camera-controls, without React or R3F.
 *
 * camera-controls owns the camera zoom: update() copies its internal zoom onto camera.zoom every
 * frame (camera-controls 3.1.2), so a direct camera.zoom write is lost on the next frame. The ortho
 * zoom therefore goes through controls.zoomTo.
 * EBATT-609: Rack 3D sets one exact box-fit pose through setLookAt (no fitToSphere, no fitToBox).
 * EBATT-BUGFIX-1339: the perspective room fit encloses the room box (roomFitSphere).
 */
import { Sphere, Vector3, type Camera, type OrthographicCamera, type PerspectiveCamera } from "three";

import {
  elevationFrame, FRONT_ELEVATION, RACK_3D, rack3dPose, type CameraPreset, type SceneBounds,
} from "./camera-presets";

/** The camera-controls surface applyPreset uses. drei's CameraControls satisfies it structurally. */
export interface PresetControls {
  maxZoom: number;
  setLookAt(px: number, py: number, pz: number, tx: number, ty: number, tz: number, enableTransition?: boolean): Promise<void>;
  zoomTo(zoom: number, enableTransition?: boolean): Promise<void>;
  fitToSphere(sphere: Sphere, enableTransition: boolean): Promise<void[]>;
}

const ORTHO_PADDING = 1.3;

/** Margin on the room box's circumsphere for edge lines and anti-aliasing (EBATT-BUGFIX-1339, #1339). */
export const ROOM_FIT_PADDING = 1.05;

/**
 * The sphere enclosing the room box (x ±L/2, y 0..H, z ±W/2: RoomEnvelope.tsx), padded by
 * ROOM_FIT_PADDING. camera-controls' fitToSphere makes it tangent to the frustum, so every room
 * corner is in view. The previous 0.6·max(L,W,H) radius was below the box's half-diagonal.
 */
export function roomFitSphere(bounds: SceneBounds): Sphere {
  const halfDiagonal = 0.5 * Math.hypot(bounds.length, bounds.width, bounds.height);
  return new Sphere(new Vector3(0, bounds.height / 2, 0), ROOM_FIT_PADDING * halfDiagonal);
}

/** Ortho frame (m) and padding per preset. EBATT-597: Front elevation frames the equipment
 *  rack (camera-presets elevationFrame); a focus-less Front elevation is the front pose. */
export function orthoFrame(preset: CameraPreset, bounds: SceneBounds): { width: number; height: number; padding: number } {
  const rack = elevationFrame(preset, bounds);
  if (rack) return rack;
  if (preset.name === "plan") return { width: bounds.length, height: bounds.width, padding: ORTHO_PADDING };
  if (preset.name === "front" || preset.name === FRONT_ELEVATION) {
    return { width: bounds.length, height: bounds.height, padding: ORTHO_PADDING };
  }
  return { width: bounds.width, height: bounds.height, padding: ORTHO_PADDING };
}

/** The zoom that fits the preset's frame. R3F sizes an ortho frustum to ±half the canvas in CSS px. */
export function orthoFitZoom(preset: CameraPreset, bounds: SceneBounds, camera: OrthographicCamera): number {
  const frame = orthoFrame(preset, bounds);
  const zoomX = (camera.right - camera.left) / (frame.width * frame.padding);
  const zoomY = (camera.top - camera.bottom) / (frame.height * frame.padding);
  return Math.min(zoomX, zoomY);
}

function isOrthographic(camera: Camera): camera is OrthographicCamera {
  return (camera as OrthographicCamera).isOrthographicCamera === true;
}

function isPerspective(camera: Camera): camera is PerspectiveCamera {
  return (camera as PerspectiveCamera).isPerspectiveCamera === true;
}

/**
 * Moves the camera to `preset` over `bounds`. Perspective presets set the pose, then fit the room
 * box's circumsphere (roomFitSphere), except Rack 3D on a perspective camera with a rack focus,
 * which sets one box-fit pose only.
 * Orthographic presets animate the pose and the fit zoom together through camera-controls, after
 * raising (never lowering) `controls.maxZoom` to the fit zoom. Calls `invalidate` once, at rest.
 */
export async function applyPreset(
  preset: CameraPreset,
  bounds: SceneBounds,
  controls: PresetControls,
  invalidate: () => void,
  camera: Camera,
): Promise<void> {
  const [px, py, pz] = preset.getPosition(bounds);
  const [tx, ty, tz] = preset.getTarget(bounds);

  if (!preset.orthographic) {
    // EBATT-609: Rack 3D refits the rack box for the live fov and aspect and keeps that pose. The room
    // fitToSphere below would re-centre on the room and undo it; fitToBox snaps to 90° (camera-controls 3.1.2).
    const rack = preset.name === RACK_3D && bounds.focus && isPerspective(camera)
      ? rack3dPose(bounds.focus, camera.getEffectiveFOV(), camera.aspect)
      : null;
    if (rack) {
      await controls.setLookAt(...rack.position, ...rack.target, true);
    } else {
      await controls.setLookAt(px, py, pz, tx, ty, tz, true);
      await controls.fitToSphere(roomFitSphere(bounds), true);
    }
  } else {
    // NaN for a perspective camera (no frustum edges); 0 or Infinity for a degenerate frame.
    // Either way: pose only, which is what the lost camera.zoom write amounted to before.
    const zoom = isOrthographic(camera) ? orthoFitZoom(preset, bounds, camera) : Number.NaN;
    const zoomable = Number.isFinite(zoom) && zoom > 0;
    // zoomTo clamps to maxZoom when it is called, and Stage's maxZoom prop can still hold the
    // previous preset's ceiling (500 rooms, 5000 Front elevation). Raise it; never lower it.
    if (zoomable && controls.maxZoom < zoom) controls.maxZoom = zoom;
    // Both transitions resolve on one camera-controls "rest", so a preset click moves no longer than before.
    await Promise.all([
      controls.setLookAt(px, py, pz, tx, ty, tz, true),
      zoomable ? controls.zoomTo(zoom, true) : Promise.resolve(),
    ]);
  }
  invalidate();
}

import { Color, type Camera, type Scene } from "three";

/** EBATT-607: the orthographic canvas background. Tailwind 3.4 slate-950, the /design-studio page
 *  colour (RoomLayout3DClient.tsx:828 `bg-slate-950`) that the transparent canvas (R3F 9.5 creates
 *  the renderer with `alpha: true`) already showed around the 1 m env square. */
export const ORTHO_BACKGROUND_COLOR = "#020617";

/** R3F 9.5's own projection test (`def.isOrthographicCamera`). */
export function isOrthographic(camera: Camera): boolean {
  return "isOrthographicCamera" in camera && camera.isOrthographicCamera === true;
}

/** three r175 draws a texture background as a 1 m box centred on the camera: it fills a perspective
 *  frame but projects to a 1 m square under an OrthographicCamera. Ortho views get a solid Color.
 *  The restore clears only its own Color, so it never overwrites a texture set since and never
 *  leaves a stale Color behind a projection switch. */
export function applyOrthoBackground(scene: Scene): () => void {
  const color = new Color(ORTHO_BACKGROUND_COLOR);
  scene.background = color;
  return () => {
    if (scene.background === color) scene.background = null;
  };
}

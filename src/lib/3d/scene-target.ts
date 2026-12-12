/**
 * Scene-target probe contract (EBATT-389 Sprint 1, spec §4).
 *
 * Pure types and string constants for the query-param-gated probe mounted in
 * `src/components/3d/canvas/SceneTargetProbe.tsx`. The probe publishes each
 * cabinet's projected screen position so a Playwright spec can aim the mouse at
 * the cabinet instead of guessing fixed canvas fractions.
 *
 * Why this lives in `src/lib/3d/` rather than beside the component (spec §4
 * puts it in the `.tsx`): the component is `"use client"` and imports
 * `@react-three/fiber`, and no e2e spec in this repo imports from
 * `src/components/**` — `drag-edit.runtime.spec.ts:56-57` inlines constants
 * precisely to avoid pulling R3F into Playwright. `src/lib/3d/fps-probe.ts:11,13`
 * + `e2e/design-studio/detail-meshes.runtime.spec.ts:28-33` is the established
 * split, and this file follows it verbatim. No imports and no runtime logic, so
 * a Playwright spec can import it safely. (Deviation D1.)
 */

/** One cabinet's world-AABB centre, projected to CSS pixels relative to the
 *  canvas's top-left corner. Add `canvas.boundingBox()`'s `x`/`y` to convert to
 *  page coordinates before handing them to `page.mouse`. */
export interface SceneTarget {
  /** The `rackId` carried by the cabinet group (SpatialCabinet.tsx:122 via
   *  Cabinet.tsx:30, or OpenRack.tsx:93 on the rack path). */
  rackId: string;
  /** CSS px from the canvas's left edge. */
  x: number;
  /** CSS px from the canvas's top edge. */
  y: number;
  /** NDC z. Outside [-1, 1] means the point is outside the camera frustum —
   *  the caller MUST skip such targets rather than click them. */
  ndcZ: number;
  /** EBATT-600: CSS px from the canvas's top edge to the highest of the object's 8 projected
   *  world-AABB corners. `bottom - top` is its on-screen height (#1436 acceptance). */
  top: number;
  /** EBATT-600: as `top`, for the lowest projected corner. */
  bottom: number;
}

/** Arm the probe with `?sceneTargets=1` on the studio URL (FpsProbe precedent).
 *  Load-bearing string: `drag-edit.runtime.spec.ts` appends it to STUDIO_URL. */
export const SCENE_TARGET_PARAM = "sceneTargets";

/** Where the on-demand reader is published. Load-bearing string: the e2e spec
 *  reads it through a `page.evaluate` bridge, so a silent rename would surface
 *  as a mystery "0 targets" — unit-pinned. */
export const SCENE_TARGET_WINDOW_KEY = "__ebattSceneTargets";

/** `userData` flag the traversal filters on. A name-only filter would be wrong:
 *  `RoomEnvelope.tsx:47` is also a *named* group. Set inline as an object
 *  literal in the render path (SpatialCabinet/OpenRack) so neither component
 *  gains an import; the two are kept in sync by the unit test, not at runtime. */
export const SCENE_TARGET_USERDATA_KEY = "isSpatialCabinet";

/** The shape published at `window[SCENE_TARGET_WINDOW_KEY]`. A function, not a
 *  snapshot: a per-frame published value would add work to a render window
 *  EBATT-388 measured as already saturated. On-demand costs nothing until a
 *  test calls it (spec §4, §7). */
export type SceneTargetReader = () => SceneTarget[];

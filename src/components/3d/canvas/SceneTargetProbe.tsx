"use client";

import { useEffect } from "react";
import { useThree } from "@react-three/fiber";
import { Box3, Vector3 } from "three";

import {
  SCENE_TARGET_PARAM,
  SCENE_TARGET_USERDATA_KEY,
  SCENE_TARGET_WINDOW_KEY,
  type SceneTarget,
  type SceneTargetReader,
} from "@/lib/3d/scene-target";

/**
 * Query-param-gated scene-target probe (EBATT-389 Sprint 1, spec §4-§5).
 *
 * Rows 4 and 6 clicked fixed canvas fractions at small, variably-placed
 * cabinets and compensated with retries. This probe lets them ask the scene
 * where the cabinet actually is.
 *
 * Two design decisions are load-bearing:
 *
 * 1. **It publishes a function, not a snapshot.** A per-frame published value
 *    would add work to `useFrame`, and EBATT-388 measured this render window as
 *    already continuously saturated — per-frame cost here would corrupt every
 *    future measurement of it. An on-demand reader costs nothing until a test
 *    calls it, so this component subscribes to NO frame loop and never calls
 *    `invalidate()` (spec §7/§10 make either a blocking finding).
 *
 * 2. **It projects the world-AABB centre, not the group origin.** The spec's
 *    sketch used `getWorldPosition`, but `OpenRack.tsx:91-96` positions its
 *    group at the rack's base with no y-offset, so the origin projects to the
 *    floor line just below the geometry — the exact miss this spec exists to
 *    eliminate. `Box3.setFromObject().getCenter()` lands inside the object's
 *    world volume on both the box and rack paths, and is immune to any future
 *    change in where a component puts its origin. (Deviation D4.) EBATT-600
 *    also publishes the vertical extent (`top`/`bottom`) as the min/max CSS y
 *    over the AABB's 8 projected corners, so a test can read the object's
 *    on-screen height (#1436). The work is still on demand: 8 extra
 *    projections per target per call, with no frame-loop subscription.
 *
 * Mounted unconditionally in `World.tsx`; fully inert — nothing is written to
 * `window` — unless the page URL carries `?sceneTargets=1`, matching the
 * `FpsProbe.tsx:48-53` precedent. A normal visitor's session is unchanged.
 */
export default function SceneTargetProbe(): null {
  const { scene, camera, size } = useThree();

  useEffect(() => {
    // Client-only arming — no SSR read of location.
    const armed =
      new URLSearchParams(window.location.search).get(SCENE_TARGET_PARAM) ===
      "1";
    if (!armed) return;

    const read: SceneTargetReader = (): SceneTarget[] => {
      const out: SceneTarget[] = [];
      // Allocated per call, not shared: the reader is on-demand, so there is no
      // per-frame allocation pressure and no mutable state to leak across calls.
      const box = new Box3();
      const v = new Vector3();
      const corner = new Vector3();
      scene.traverse((o) => {
        if (!o.name || o.userData?.[SCENE_TARGET_USERDATA_KEY] !== true) return;
        box.setFromObject(o);
        // An empty group's AABB centres at (0,0,0) — a false target at the
        // world origin. Skip rather than publish a coordinate that grabs
        // nothing (risk R6).
        if (box.isEmpty()) return;
        box.getCenter(v);
        v.project(camera);
        // EBATT-600: vertical screen extent over the 8 AABB corners (min/max CSS y).
        let top = Infinity;
        let bottom = -Infinity;
        for (let i = 0; i < 8; i++) {
          corner.set(
            i & 1 ? box.max.x : box.min.x,
            i & 2 ? box.max.y : box.min.y,
            i & 4 ? box.max.z : box.min.z,
          );
          const cssY = ((1 - corner.project(camera).y) / 2) * size.height;
          top = Math.min(top, cssY);
          bottom = Math.max(bottom, cssY);
        }
        out.push({
          rackId: o.name,
          x: ((v.x + 1) / 2) * size.width,
          y: ((1 - v.y) / 2) * size.height,
          ndcZ: v.z,
          top,
          bottom,
        });
      });
      return out;
    };

    const w = window as unknown as Record<string, SceneTargetReader | undefined>;
    w[SCENE_TARGET_WINDOW_KEY] = read;

    return (): void => {
      delete w[SCENE_TARGET_WINDOW_KEY];
    };
  }, [scene, camera, size]);

  return null;
}

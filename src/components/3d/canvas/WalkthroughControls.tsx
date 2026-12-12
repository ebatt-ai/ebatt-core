"use client";

import { useEffect, useMemo, useRef } from "react";
import { PointerLockControls } from "@react-three/drei/core/PointerLockControls";
import { useFrame, useThree } from "@react-three/fiber";
import { Vector3 } from "three";
// three-stdlib PointerLockControlsImpl: lock()/unlock()/isLocked, events
// change/lock/unlock — the same transitive-dep type import drei's own d.ts
// uses (Controls.tsx L4 imports transitive `camera-controls` the same way).
import type { PointerLockControls as PointerLockControlsImpl } from "three-stdlib";

import {
  cabinetAabbs,
  clampWalkMove,
  eyeHeight,
  MOVE_SPEED_MPS,
  spawnPose,
} from "@/lib/3d/walkthrough";
import type { PositionedCabinet } from "@/lib/3d/spatial-bridge";

type WalkthroughControlsProps = {
  room: { length: number; width: number; height: number };
  cabinets: readonly PositionedCabinet[];
  /** Fired on Esc (native unlock or explicit keydown) — idempotent. */
  onExit: () => void;
};

// D10: module-scope scratch vectors — zero per-frame allocation.
const UP_V = new Vector3(0, 1, 0);
const forwardV = new Vector3();
const rightV = new Vector3();
const moveV = new Vector3();

const MOVE_CODES = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);

/**
 * First-person walk-through mode (EBATT-311, spec §4.3): drei
 * PointerLockControls for look, WASD/arrow movement through the Sprint-1
 * clampWalkMove collision core, demand-frameloop discipline, Esc exit.
 * Mounted by Stage in place of <Controls> while walkthroughActive (D1); no
 * makeDefault (D2) so state.controls stays null and SceneController /
 * CabinetDragControls null guards no-op during walk-through.
 */
export default function WalkthroughControls({
  room,
  cabinets,
  onExit,
}: WalkthroughControlsProps): React.ReactElement {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);

  // Memoised on `cabinets` — regeneration during walk-through refreshes
  // collision without touching the camera (§3 step 4).
  const aabbs = useMemo(() => cabinetAabbs(cabinets), [cabinets]);
  const eyeH = useMemo(() => eyeHeight(room.height), [room.height]);

  const keysRef = useRef(new Set<string>());
  const plcRef = useRef<PointerLockControlsImpl | null>(null);
  const spawnedRef = useRef(false);

  // D4: spawn exactly once per mount — dep changes (cabinet regeneration
  // mid-mode) refresh only the memoised AABBs and never re-teleport the
  // camera (EBATT-294 contract).
  useEffect(() => {
    if (spawnedRef.current) return;
    spawnedRef.current = true;
    const pose = spawnPose(room, cabinetAabbs(cabinets));
    camera.position.set(pose.position.x, eyeHeight(room.height), pose.position.z);
    camera.lookAt(...pose.target);
    invalidate();
    // Best-effort: browsers may deny a lock request outside a user gesture
    // (§2.5); the canvas click listener below is the reliable trigger.
    plcRef.current?.lock();
  }, [camera, room, cabinets, invalidate]);

  // D5: window-level key tracking, mount-scoped. Guard order: form-field
  // target, modifier combos (§2.6), Esc exit, then the move set.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === "Escape") {
        onExit();
        return;
      }
      if (!MOVE_CODES.has(e.code)) return;
      e.preventDefault(); // arrows otherwise scroll the page
      keysRef.current.add(e.code);
      invalidate(); // kick the demand loop; useFrame sustains it
    };
    // Unconditional delete: a key released after a modifier was pressed
    // mid-hold must not stick.
    const onKeyUp = (e: KeyboardEvent): void => {
      keysRef.current.delete(e.code);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [onExit, invalidate]);

  // D3: our own canvas-scoped click → lock. The selector passed to drei below
  // deliberately matches nothing, so this is the SINGLE lock trigger.
  useEffect(() => {
    const el = gl.domElement;
    const requestLock = (): void => plcRef.current?.lock();
    el.addEventListener("click", requestLock);
    return () => {
      el.removeEventListener("click", requestLock);
      // D8: safety-net unlock — drei's disconnect() does not unlock, and
      // Sprint 4's preset-override exit path can unmount while locked.
      if (document.pointerLockElement) document.exitPointerLock();
    };
  }, [gl]);

  // D7: spec §5-Sprint-2 movement body, transcribed verbatim.
  useFrame((state, delta) => {
    const keys = keysRef.current;
    if (keys.size === 0) return;
    const dt = Math.min(delta, 0.1);
    state.camera.getWorldDirection(forwardV);
    forwardV.y = 0;
    forwardV.normalize();
    rightV.crossVectors(forwardV, UP_V);
    const f = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) -
              (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);
    const s = (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) -
              (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0);
    if (f !== 0 || s !== 0) {
      moveV.set(0, 0, 0).addScaledVector(forwardV, f).addScaledVector(rightV, s)
        .normalize().multiplyScalar(MOVE_SPEED_MPS * dt);
      const next = clampWalkMove(
        { x: state.camera.position.x, z: state.camera.position.z },
        { x: moveV.x, z: moveV.z },
        room,
        aabbs,
      );
      state.camera.position.set(next.x, eyeH, next.z);
    }
    // frameloop is "demand" (World.tsx L94–96): sustain the loop while keys are held.
    state.invalidate();
  });

  return (
    <PointerLockControls
      ref={plcRef}
      // D3: deliberately non-matching selector — querySelectorAll returns
      // empty, so drei binds ZERO click listeners (unscoped, it binds
      // click→lock on `document`, which would re-lock on Sprint 4's
      // toolbar-exit click). No makeDefault (D2).
      selector="[data-ebatt-walkthrough-lock]"
      onChange={() => invalidate()}
      onUnlock={onExit}
    />
  );
}

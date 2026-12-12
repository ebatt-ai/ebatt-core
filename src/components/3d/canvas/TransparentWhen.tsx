"use client";

import { useCallback, useEffect, useRef } from "react";
import { Controller } from "@react-spring/three";
import { useFrame, useThree } from "@react-three/fiber";
import { Group, type Material, type Mesh } from "three";

import {
  nextPanelId,
  registerPanel,
  type PanelSample,
} from "@/lib/3d/transparency-probe";

import useRelativeCameraPosition from "../hooks/useRelativeCameraPosition";

type TransparentWhenProps = {
  behind?: boolean;
  above?: boolean;
  opacity?: number;
  /**
   * EBATT-BUGFIX-573 — both angles are in RADIANS, and both were declared here
   * but never destructured, so until this fix every panel silently classified
   * against the hook's module defaults (45°/60°) instead of its configured
   * value. The unit is settled by the live call sites in Cabinet.tsx, which
   * pass `Math.PI / 9` (:80) and `3.3161255788` = radians(190) (:71).
   *
   * `behindAngle` substitutes for the hook's `sideAngle`: the half-width of the
   * front azimuth arc past which the camera counts as "behind". Default
   * `Math.PI / 4`. A value **greater than `Math.PI`** makes the front test
   * unconditionally true, i.e. it opts this panel out of behind-fading
   * entirely — that is what Cabinet.tsx's radians(190) is for.
   */
  behindAngle?: number;
  /**
   * Substitutes for the hook's `topAngle`: elevation **above the horizon**
   * past which the camera counts as "above". RADIANS, default `Math.PI / 3`.
   * See `behindAngle` above for the unit evidence.
   */
  aboveAngle?: number;
};

export default function TransparentWhen({
  behind = false,
  above = false,
  opacity = 0.5,
  behindAngle,
  aboveAngle,
}: TransparentWhenProps): React.ReactElement {
  const groupRef = useRef<Group>(null!);

  // Not memoised deliberately: the values are read inside the useFrame closure,
  // R3F refreshes that callback ref every render, and every live call-site value
  // is a module constant.
  const relCamPos = useRelativeCameraPosition(groupRef, {
    sideAngle: behindAngle,
    topAngle: aboveAngle,
  });

  const initialOpacity = useRef<number>(1);
  const materialRef = useRef<
    Material & { opacity?: number; transparent?: boolean }
  >(null!);

  const isTransparent = useRef(false);

  // EBATT-385 §4.4. Lazily seeded, NOT `useRef({ id: nextPanelId(), ... })`:
  // that argument is evaluated on EVERY render even though only the first is
  // kept, so ids would burn per re-render and stop being reproducible (§4.2).
  const sampleRef = useRef<PanelSample>(null!);
  if (!sampleRef.current) {
    sampleRef.current = {
      id: nextPanelId(),
      opacity: -1,
      transparent: false,
      isTransparent: false,
      shouldBeTransparent: false,
      contract: behind || above,
      initOpacity: -1,
      goal: -1,
      peak: -1,
      horizontal: "front",
      vertical: "center",
    };
  }
  useEffect(() => registerPanel(sampleRef.current), []);

  const invalidate = useThree((state) => state.invalidate);

  /** EBATT-385 — THE ROW-8 FIX. A plain Controller held in a ref, NOT
   *  `useSpring`.
   *
   *  What `useSpring` did wrong, measured in CI by the census below
   *  (`cgoalT=0/0/0/T/0` at the pre-entry capture across three runs and two
   *  scene regimes — every transparent-classified panel targeting 1.0 and none
   *  targeting 0.384, with `cinit=0.9600/0.9600` ruling out a bad bind):
   *  `useSprings`' layout effect (@react-spring/core dist:1753-1777) has NO
   *  dependency array, so it re-runs on EVERY React commit. Because nothing
   *  here passed a `ref`, `ctrl.ref` was never assigned — `SpringRef.add`
   *  (dist:1643-1647) only pushes into an array and `replaceRef`
   *  (dist:120-126) needs an `update2.ref` we never supplied — so the effect
   *  took `ctrl.start(update2)` and re-asserted the memoised declarative
   *  `{ to: { opacity: 1 } }` forever. Any commit landing after a transparency
   *  edge reset the goal from 0.384 back to 1.0; the spring ran there, wrote
   *  exactly 1.0 to the material (ABOVE Block.tsx's authored 0.96) and then
   *  dequeued. The fade was not failing to arrive — it was not being aimed at.
   *
   *  Why a bare Controller rather than the canonical `useSpringRef` + `ref`
   *  fix: with `ctrl.ref` set the layout effect pushes into `ctrl.queue`
   *  instead, and `Controller.start(props)` (dist:1372-1383) drains that queue
   *  only when called with NO arguments — which this component never does. The
   *  queue would grow one entry per commit forever (measured: 25 commits, 25
   *  entries) and any future `start()` would flush every accumulated
   *  `{opacity: 1}` and silently reintroduce this bug. Measured both ways.
   *
   *  This component never used the animated half of `useSpring` — it
   *  destructured `[, api]` and wrote the material by hand in `onChange` — so
   *  the hook was only ever an imperative spring factory. A bare Controller is
   *  that factory without the React lifecycle, and emits the identical
   *  `onChange(result, ctrl)` payload. The spring remains the SOLE writer of
   *  material.opacity, performs no per-frame write, and dequeues at rest so the
   *  scene returns to true demand idle. */
  const springRef = useRef<Controller<{ opacity: number }>>(null!);
  if (!springRef.current) {
    springRef.current = new Controller<{ opacity: number }>({
      opacity: 1,
      config: { mass: 5, tension: 1500, friction: 150, precision: 0.001 },
      onChange: (props) => {
        if (materialRef.current) {
          materialRef.current.transparent = true;
          materialRef.current.opacity = props.value.opacity;
          // World.tsx sets frameloop:"demand", so a material write that does
          // not request a frame is applied and never painted. One request per
          // write is bounded — it stops when the spring rests and dequeues.
          invalidate();
        }
      },
    });
  }
  // Nothing else owns this spring's lifetime now that the hook does not, and
  // `useSpring` used to stop its controllers on unmount (dist:1778-1780).
  useEffect(() => {
    const spring = springRef.current;
    return () => void spring.stop();
  }, []);

  /** True once `initialOpacity.current` holds the material's AUTHORED opacity.
   *  The previous mount-only effect fired before R3F had necessarily attached a
   *  material carrying a numeric opacity, had empty deps and never retried, so
   *  `initialOpacity` could stay at its useRef(1) default and the OPAQUE goal
   *  became 1.0 — above Block.tsx's authored 0.96. Captured EXACTLY ONCE, and
   *  only from mount/`useFrame`, both of which run before this instance's first
   *  `start`, so a spring write can never be mistaken for the authored value.
   *  Re-capturing after a write would latch 0.384 as the opaque goal. */
  const opaqueBound = useRef(false);

  const bindMaterial = useCallback((): void => {
    if (opaqueBound.current) return;
    const mesh = groupRef.current?.parent as Mesh | undefined;
    const material = mesh?.material as
      | (Material & { opacity?: number; transparent?: boolean })
      | undefined;
    if (!material) return;
    // A declined bind must leave the ref NULL, so `?? -1` still yields the
    // sentinel and a spring write can never land on a material whose authored
    // opacity has not been captured.
    if (typeof material.opacity !== "number") return; // retry on the next frame
    materialRef.current = material;
    initialOpacity.current = material.opacity;
    sampleRef.current.initOpacity = material.opacity;
    opaqueBound.current = true;
  }, []);

  useEffect(() => bindMaterial(), [bindMaterial]);

  useFrame(() => {
    bindMaterial();
    const mesh = groupRef.current?.parent as Mesh;
    if (mesh) {
      const newShouldBeTransparent =
        (behind && relCamPos.current.horizontal !== "front") ||
        (above && relCamPos.current.vertical === "above");

      // Publish BEFORE the edge test below, so `shouldBeTransparent` is the
      // classification the edge test is about to receive and `isTransparent`
      // is the held value it is about to be compared with (§4.4). Assignments
      // only — no maths, no allocation. `direction`/`cameraForward` are
      // deliberately absent: they are module-level Vector3 singletons aliased
      // across every instance (useRelativeCameraPosition.tsx:24-27).
      const s = sampleRef.current;
      s.shouldBeTransparent = newShouldBeTransparent;
      s.isTransparent = isTransparent.current;
      s.horizontal = relCamPos.current.horizontal;
      s.vertical = relCamPos.current.vertical;
      // Census, READ-ONLY: reuses the SAME material read that already fed
      // s.opacity, plus the spring's public `goal` getter. `peak` is monotone,
      // so it can only UNDER-report an excursion; it can never invent one.
      const mo = materialRef.current?.opacity;
      s.opacity = mo ?? -1;
      if (typeof mo === "number" && mo > s.peak) s.peak = mo;
      const g = springRef.current.springs.opacity.goal;
      s.goal = typeof g === "number" && Number.isFinite(g) ? g : -1;
      s.transparent = materialRef.current?.transparent ?? false;

      if (newShouldBeTransparent !== isTransparent.current) {
        isTransparent.current = newShouldBeTransparent;
        springRef.current.start({
          opacity: newShouldBeTransparent
            ? opacity * initialOpacity.current
            : initialOpacity.current,
        });
      }
    }
  });

  return <group ref={groupRef} />;
}

// @vitest-environment jsdom
/**
 * EBATT-385 Sprint 5 — regression test for the row-8 GOAL RETARGET.
 *
 * Every other TransparentWhen unit test mocks `@react-spring/three`, which is
 * why five attempts never saw this: the defect lives in react-spring's own
 * React lifecycle, and a mocked `useSpring` has no lifecycle to get wrong.
 * This file therefore uses the REAL library and mocks only R3F.
 *
 * The defect, measured in CI by the Sprint-5 census (`cgoalT=0/0/0/T/0` at F0
 * in runs 30974714679 and 30974727122, with `cinit=0.9600/0.9600` ruling out an
 * orphan bind): after a transparency edge sets the spring's target to 0.384,
 * the NEXT React commit resets it to 1.0. `useSprings`' layout effect
 * (@react-spring/core dist:1753-1777) has NO dependency array, so it re-runs on
 * every commit, and because the app passes no `ref` the `ctrl.ref` branch is
 * dead and it takes `ctrl.start(update2)` — re-asserting the memoised
 * declarative `{ to: { opacity: 1 } }` forever. The spring then runs to 1.0,
 * writes it to the material (ABOVE the authored 0.96) and dequeues, which is
 * why the fade never lands at F0 and why frame pumps changed nothing.
 *
 * The invariant this pins: a React re-render must not move the spring's goal.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import React from "react";

import { readPanels, WALKTHROUGH_OPACITY } from "@/lib/3d/transparency-probe";

const fiber = vi.hoisted(() => {
  const invalidate = vi.fn();
  return {
    frames: [] as Array<() => void>,
    invalidate,
    state: { invalidate } as Record<string, unknown>,
  };
});

// `@react-spring/three` imports `applyProps` and `addEffect` from R3F at module
// load, so both must exist on the mock or the real library cannot be imported.
// `addEffect` is a no-op here: this file drives no animation frames, and every
// assertion below reads a target that `start()` sets SYNCHRONOUSLY.
vi.mock("@react-three/fiber", () => ({
  useThree: (selector?: (s: Record<string, unknown>) => unknown) =>
    selector ? selector(fiber.state) : fiber.state,
  useFrame: (cb: () => void) => {
    fiber.frames.push(cb);
  },
  addEffect: () => () => {},
  applyProps: () => {},
}));

const cam = vi.hoisted(() => ({
  current: { horizontal: "front", vertical: "center" },
}));
vi.mock("@/components/3d/hooks/useRelativeCameraPosition", () => ({
  default: () => cam,
}));

import TransparentWhen from "../canvas/TransparentWhen";

function frame(): void {
  fiber.frames[fiber.frames.length - 1]?.();
}

function attachParent(container: HTMLElement, material: object | null): void {
  const node = container.querySelector("group");
  (node as unknown as { parent: unknown }).parent = { material };
}

const last = (): ReturnType<typeof readPanels>[number] =>
  readPanels()[readPanels().length - 1];

afterEach(() => {
  cleanup();
  fiber.frames = [];
  cam.current = { horizontal: "front", vertical: "center" };
  fiber.invalidate.mockClear();
});

describe("TransparentWhen opacity spring goal (row-8 retarget regression)", () => {
  it("keeps the transparent goal across a React re-render", () => {
    // A panel the classifier already wants transparent, exactly as at F0.
    cam.current = { horizontal: "right", vertical: "center" };
    const { container, rerender } = render(
      <TransparentWhen behind opacity={0.4} />,
    );
    attachParent(container, { opacity: 0.96, transparent: true });

    frame(); // binds the material, then the edge fires -> start(0.384)
    frame(); // publishes the post-edge goal into the census sample

    expect(last().initOpacity).toBeCloseTo(0.96, 6);
    expect(last().goal).toBeCloseTo(WALKTHROUGH_OPACITY, 6);

    // ONE React commit. Nothing about the scene has changed.
    rerender(<TransparentWhen behind opacity={0.4} />);
    frame();

    // Before the fix this reads 1 — the declarative initial value, re-asserted.
    expect(last().goal).toBeCloseTo(WALKTHROUGH_OPACITY, 6);
  });

  it("survives repeated re-renders, which is what a live scene produces", () => {
    cam.current = { horizontal: "right", vertical: "center" };
    const { container, rerender } = render(
      <TransparentWhen behind opacity={0.4} />,
    );
    attachParent(container, { opacity: 0.96, transparent: true });
    frame();
    frame();

    for (let commit = 0; commit < 10; commit += 1) {
      rerender(<TransparentWhen behind opacity={0.4} />);
      frame();
    }

    expect(last().goal).toBeCloseTo(WALKTHROUGH_OPACITY, 6);
  });

  it("still retargets when the classification genuinely flips back", () => {
    cam.current = { horizontal: "right", vertical: "center" };
    const { container, rerender } = render(
      <TransparentWhen behind opacity={0.4} />,
    );
    attachParent(container, { opacity: 0.96, transparent: true });
    frame();
    frame();
    expect(last().goal).toBeCloseTo(WALKTHROUGH_OPACITY, 6);

    // A real edge back to opaque must still move the goal to the authored value.
    cam.current = { horizontal: "front", vertical: "center" };
    rerender(<TransparentWhen behind opacity={0.4} />);
    frame();
    frame();

    expect(last().goal).toBeCloseTo(0.96, 6);
  });
});

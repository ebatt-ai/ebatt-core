// @vitest-environment jsdom
/**
 * EBATT-BUGFIX-573 — acceptance A1 and A2: TransparentWhen actually reads
 * `behindAngle`/`aboveAngle` and reaches the classification with them.
 *
 * Deliberately does NOT `vi.mock` useRelativeCameraPosition (unlike the sibling
 * transparency-probe-register.test.tsx:57-59, which mocks it wholesale and so
 * structurally cannot exercise threading). The real hook runs against real
 * `three` matrices; only R3F and react-spring are mocked.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import React from "react";
import { Matrix4, PerspectiveCamera } from "three";

import { readPanels } from "@/lib/3d/transparency-probe";

const fiber = vi.hoisted(() => ({
  frames: [] as Array<() => void>,
  state: {} as { camera?: unknown },
}));
vi.mock("@react-three/fiber", () => ({
  useThree: (selector?: (s: unknown) => unknown) =>
    selector ? selector(fiber.state) : fiber.state,
  useFrame: (cb: () => void) => {
    fiber.frames.push(cb);
  },
}));

// EBATT-BUGFIX-573B: this file was authored against a TransparentWhen that
// called `useSpring`. EBATT-385 row 8 (d3802672) replaced it with a plain
// Controller held in a ref, so the seam mocked here is the CONSTRUCTOR — same
// shape as the sibling transparency-probe-register.test.tsx:39-51. Both members
// are load-bearing: `start` is called on a transparency edge
// (TransparentWhen.tsx:206) and `springs.opacity.goal` is read EVERY frame for
// the census (:200), so omitting the getter makes `frame()` throw.
const spring = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn(), goal: 1 }));
vi.mock("@react-spring/three", () => ({
  Controller: class {
    start = spring.start;
    stop = spring.stop;
    springs = {
      opacity: {
        get goal(): number {
          return spring.goal;
        },
      },
    };
  },
}));

import TransparentWhen from "../canvas/TransparentWhen";

const RAD = Math.PI / 180;
/** radians(190) — the opt-out `behind` value Cabinet.tsx:71 passes. */
const OPT_OUT = 3.3161255788;

/** Position the shared camera at (azimuth, elevation) degrees, radius 10. */
function placeCamera(azimuthDeg: number, elevationDeg: number): void {
  const az = azimuthDeg * RAD;
  const el = elevationDeg * RAD;
  const camera = new PerspectiveCamera();
  camera.position.set(
    10 * Math.cos(el) * Math.sin(az),
    10 * Math.sin(el),
    10 * Math.cos(el) * Math.cos(az),
  );
  camera.updateMatrixWorld();
  fiber.state.camera = camera;
}

/**
 * jsdom host nodes have neither `.parent` (read at TransparentWhen.tsx:158 and
 * :177) nor `.matrixWorld` (the hook's object position source). Same idiom as
 * transparency-probe-register.test.tsx:77-80, extended for the real hook.
 * Identity matrix ⇒ every panel sits at the origin, so all instances in a case
 * share one camera-relative pose and only the angles differ.
 */
function attachParents(container: HTMLElement): void {
  container.querySelectorAll("group").forEach((node) => {
    const n = node as unknown as { parent: unknown; matrixWorld: Matrix4 };
    n.parent = { material: null };
    n.matrixWorld = new Matrix4();
  });
}

/**
 * Invoke EVERY collected callback in registration order, not just the last:
 * the hook is called at TransparentWhen.tsx:54 and registers its own useFrame
 * (useRelativeCameraPosition.tsx:63) before the component's at :175, so it must
 * run first for the classification to be fresh when the component reads it.
 */
function frame(): void {
  fiber.frames.forEach((cb) => cb());
}

afterEach(() => {
  cleanup(); // unmount unregisters every sample — no leak into the next case
  fiber.frames = [];
  spring.start.mockClear();
});

describe("TransparentWhen honours behindAngle (A1)", () => {
  it("classifies two instances differently under one camera pose", () => {
    placeCamera(50, 0); // outside the default 45 deg front arc
    const before = readPanels().length;
    const { container } = render(
      <>
        <TransparentWhen behind behindAngle={Math.PI / 4} opacity={0.4} />
        <TransparentWhen behind behindAngle={OPT_OUT} opacity={0.4} />
      </>,
    );
    attachParents(container);
    frame();

    const [narrow, optedOut] = readPanels().slice(before);
    expect(narrow.horizontal).toBe("right");
    expect(narrow.shouldBeTransparent).toBe(true);
    expect(optedOut.horizontal).toBe("front");
    expect(optedOut.shouldBeTransparent).toBe(false);
  });

  it("honours aboveAngle per instance too", () => {
    placeCamera(0, 30); // 30 deg elevation: above PI/9, below the PI/3 default
    const before = readPanels().length;
    const { container } = render(
      <>
        <TransparentWhen above opacity={0.4} />
        <TransparentWhen above aboveAngle={Math.PI / 9} opacity={0.4} />
      </>,
    );
    attachParents(container);
    frame();

    const [dflt, lowered] = readPanels().slice(before);
    expect(dflt.vertical).toBe("center");
    expect(dflt.shouldBeTransparent).toBe(false);
    expect(lowered.vertical).toBe("above");
    expect(lowered.shouldBeTransparent).toBe(true);
  });
});

describe("TransparentWhen at a default-view pose (A2)", () => {
  // Azimuth 50 deg / elevation 27 deg — a front-ish post-generate free-orbit
  // pose just outside the hardcoded 45 deg arc, which is what made 6 of 26
  // panels classify should-be-transparent (spec, measured facts 5).
  it("stays quiet with the configured angle and fades without it", () => {
    placeCamera(50, 27);

    const before = readPanels().length;
    const configured = render(
      <TransparentWhen behind behindAngle={OPT_OUT} opacity={0.4} />,
    );
    attachParents(configured.container);
    frame();
    expect(readPanels().slice(before)[0].shouldBeTransparent).toBe(false);

    cleanup();
    fiber.frames = [];

    // Same pose, angle omitted: today's shipped behaviour.
    const after = readPanels().length;
    const legacy = render(<TransparentWhen behind opacity={0.4} />);
    attachParents(legacy.container);
    frame();
    expect(readPanels().slice(after)[0].shouldBeTransparent).toBe(true);
  });
});

// @vitest-environment jsdom
/**
 * EBATT-385 Sprint 2 — the probe's scene-side contract (spec §5 cases 1-6).
 * Harness A (jsdom + @testing-library/react, precedent
 * ebatt-382-pose-restore.test.tsx): registration lives in a `useEffect`, and
 * the plain-function precedents (measure-group.test.tsx:18-20) mock
 * `useEffect` to a no-op, so effects must genuinely run here.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import React from "react";

import {
  readPanels,
  TRANSPARENCY_PROBE_WINDOW_KEY,
} from "@/lib/3d/transparency-probe";

const fiber = vi.hoisted(() => ({
  frames: [] as Array<() => void>,
  invalidate: vi.fn(),
  state: {} as Record<string, unknown>,
}));
fiber.state = { gl: { info: { render: { frame: 41 } } }, invalidate: fiber.invalidate };
vi.mock("@react-three/fiber", () => ({
  useThree: (selector?: (s: Record<string, unknown>) => unknown) =>
    selector ? selector(fiber.state) : fiber.state,
  useFrame: (cb: () => void) => {
    fiber.frames.push(cb);
  },
}));

// EBATT-385: the component no longer calls `useSpring`. The
// dependency-array-free layout effect inside `useSprings`
// (@react-spring/core dist:1753-1777) re-asserted the declarative
// `{ to: { opacity: 1 } }` on every React commit and reset the goal — the
// row-8 defect, pinned by transparency-goal-retarget.test.tsx. It now holds a
// plain Controller in a ref, so the seam mocked here is the CONSTRUCTOR.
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

// Controls the classification inputs without driving the real per-frame math.
const cam = vi.hoisted(() => ({
  current: { horizontal: "front", vertical: "center" },
}));
vi.mock("@/components/3d/hooks/useRelativeCameraPosition", () => ({
  default: () => cam,
}));

import TransparencyProbe from "../canvas/TransparencyProbe";
import TransparentWhen from "../canvas/TransparentWhen";

/** Drive the most recently registered useFrame. EBATT-385 Sprint 3 correction:
 *  the earlier note here claimed hook order puts useRelativeCameraPosition's
 *  callback first — it does not. That hook is MOCKED at :39-41 to a plain
 *  function returning an object and registers no useFrame at all, so under this
 *  harness the component under test owns the only callback (TransparentWhen's
 *  in the first describe, TransparencyProbe's in the second) and `frames` is
 *  reset between cases. Driving the real camera hook would need a genuine
 *  matrixWorld, which is exactly why it is mocked out. */
function frame(): void {
  fiber.frames[fiber.frames.length - 1]?.();
}

/** Satisfies `groupRef.current.parent` — a jsdom host node has no `.parent`. */
function attachParent(container: HTMLElement): void {
  const node = container.querySelector("group");
  (node as unknown as { parent: unknown }).parent = { material: null };
}

const last = (): ReturnType<typeof readPanels>[number] =>
  readPanels()[readPanels().length - 1];

const winKey = (): unknown =>
  (window as unknown as Record<string, unknown>)[TRANSPARENCY_PROBE_WINDOW_KEY];

afterEach(() => {
  cleanup(); // unmount effects unregister every sample — no leak into the next case
  fiber.frames = [];
  cam.current = { horizontal: "front", vertical: "center" };
  spring.start.mockClear();
  window.history.replaceState({}, "", "/");
  delete (window as unknown as Record<string, unknown>)[
    TRANSPARENCY_PROBE_WINDOW_KEY
  ];
});

describe("TransparentWhen panel registration", () => {
  it("registers one sample on mount and removes it on unmount", () => {
    const before = readPanels().length;
    const view = render(<TransparentWhen behind above opacity={0.4} />);
    expect(readPanels()).toHaveLength(before + 1);
    view.unmount();
    expect(readPanels()).toHaveLength(before);
  });

  it("gives N instances N distinct ids and N entries", () => {
    const before = readPanels().length;
    render(
      <>
        <TransparentWhen behind />
        <TransparentWhen behind />
      </>,
    );
    const ids = readPanels().map((p) => p.id);
    expect(ids).toHaveLength(before + 2);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("publishes the shouldBeTransparent the edge test receives, before it runs", () => {
    const { container } = render(
      <TransparentWhen behind above opacity={0.4} />,
    );
    attachParent(container);
    cam.current = { horizontal: "back", vertical: "center" };

    frame();
    // The edge fired this frame, so the published pair is (true, false): the
    // classification, and the held value it was compared against.
    const s = last();
    expect(s.shouldBeTransparent).toBe(true);
    expect(s.isTransparent).toBe(false);
    expect(s.horizontal).toBe("back");
    expect(spring.start).toHaveBeenCalledTimes(1);

    frame(); // held state has caught up: no second edge, and the sample says so
    expect(s.isTransparent).toBe(true);
    expect(spring.start).toHaveBeenCalledTimes(1);
  });

  it("reads opacity as -1 before the material binds — never undefined or NaN", () => {
    const { container } = render(<TransparentWhen behind opacity={0.4} />);
    attachParent(container);
    frame();
    expect(last().opacity).toBe(-1);
    expect(Number.isNaN(last().opacity)).toBe(false);
    expect(last().transparent).toBe(false);
  });
});

describe("TransparencyProbe window handle", () => {
  it("installs nothing on window when the query param is absent", () => {
    render(<TransparencyProbe />);
    expect(winKey()).toBeUndefined();
    frame();
    expect(winKey()).toBeUndefined();
  });

  it("installs when armed and deletes the key on unmount", () => {
    window.history.replaceState({}, "", "/?transparencyProbe=1");
    const view = render(<TransparencyProbe />);
    expect(winKey()).toBeDefined();
    frame();
    const h = winKey() as { armed: boolean; renders: number; glFrames: number };
    expect(h.armed).toBe(true);
    expect(h.renders).toBe(1);
    expect(h.glFrames).toBe(41);
    view.unmount();
    expect(winKey()).toBeUndefined();
  });
});

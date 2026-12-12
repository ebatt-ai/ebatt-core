/**
 * EBATT-BUGFIX-573 — per-call `sideAngle`/`topAngle` threading in
 * useRelativeCameraPosition.
 *
 * The maths is the real `three` maths; only R3F is mocked (idiom borrowed from
 * transparency-probe-register.test.tsx:18-30 — `useFrame` pushes callbacks into
 * an array the test invokes by hand). `useRef` is stubbed so the hook can be
 * called outside a renderer, matching the plain-function precedent in
 * measure-group.test.tsx; the hook uses no other React hook.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Object3D, PerspectiveCamera } from "three";

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useRef: <T,>(initial: T): { current: T } => ({ current: initial }),
  };
});

const fiber = vi.hoisted(() => ({
  frames: [] as Array<() => void>,
  state: {} as { camera?: PerspectiveCamera },
}));
vi.mock("@react-three/fiber", () => ({
  useThree: (selector?: (s: unknown) => unknown) =>
    selector ? selector(fiber.state) : fiber.state,
  useFrame: (cb: () => void) => {
    fiber.frames.push(cb);
  },
}));

import useRelativeCameraPosition, {
  DEFAULT_SIDE_ANGLE,
  DEFAULT_TOP_ANGLE,
  type HasPosition,
  type RelativeCameraAngles,
  type RelativeCameraPosition,
} from "../useRelativeCameraPosition";

const RAD = Math.PI / 180;
/** radians(190) — the opt-out sentinel Cabinet.tsx:71 passes as `behind`. */
const OPT_OUT = 3.3161255788;

/**
 * Place the camera at (azimuth, elevation) degrees about an object at the
 * origin, run one frame, and return the classification. Azimuth is measured
 * from +z toward +x, matching `atan2(direction.x, direction.z)`.
 */
function classify(
  azimuthDeg: number,
  elevationDeg: number,
  angles?: RelativeCameraAngles,
): RelativeCameraPosition {
  const az = azimuthDeg * RAD;
  const el = elevationDeg * RAD;
  const r = 10;

  const camera = new PerspectiveCamera();
  camera.position.set(
    r * Math.cos(el) * Math.sin(az),
    r * Math.sin(el),
    r * Math.cos(el) * Math.cos(az),
  );
  camera.updateMatrixWorld();
  fiber.state.camera = camera;

  const object = new Object3D();
  object.updateMatrixWorld();

  const ref = { current: object } as React.RefObject<HasPosition>;
  // Intentional: `useRef` is stubbed above precisely so the hook can be driven
  // outside a renderer, and this helper is a test driver, not a component.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const result = useRelativeCameraPosition(ref, angles);
  fiber.frames.forEach((cb) => cb());
  return result.current;
}

beforeEach(() => {
  fiber.frames = [];
});

describe("useRelativeCameraPosition angle defaults", () => {
  it("exports the module defaults it has always used", () => {
    expect(DEFAULT_SIDE_ANGLE).toBe(Math.PI / 4);
    expect(DEFAULT_TOP_ANGLE).toBe(Math.PI / 3);
  });

  it("classifies azimuth 50 deg as right and 40 deg as front with no options", () => {
    expect(classify(50, 0).horizontal).toBe("right");
    fiber.frames = [];
    expect(classify(40, 0).horizontal).toBe("front");
  });

  it("classifies elevation 70 deg as above and 30 deg as center with no options", () => {
    expect(classify(0, 70).vertical).toBe("above");
    fiber.frames = [];
    expect(classify(0, 30).vertical).toBe("center");
  });

  it("treats an options object of all-undefined as no options", () => {
    expect(
      classify(50, 30, { sideAngle: undefined, topAngle: undefined }).horizontal,
    ).toBe("right");
  });
});

describe("useRelativeCameraPosition per-call angles", () => {
  it("widens the front arc: sideAngle 1 rad makes azimuth 50 deg front", () => {
    expect(classify(50, 0, { sideAngle: 1 }).horizontal).toBe("front");
  });

  it("sideAngle > PI opts the object out of behind classification entirely", () => {
    for (const azimuth of [50, 90, 135, 179, -179, -90]) {
      fiber.frames = [];
      expect(classify(azimuth, 0, { sideAngle: OPT_OUT }).horizontal).toBe(
        "front",
      );
    }
  });

  it("lowers the above threshold: topAngle PI/9 makes elevation 30 deg above", () => {
    expect(classify(0, 30, { topAngle: Math.PI / 9 }).vertical).toBe("above");
    fiber.frames = [];
    expect(classify(0, 30, { topAngle: Math.PI / 9 }).verticalAngle).toBeCloseTo(
      30 * RAD,
      6,
    );
  });

  it("applies topAngle symmetrically below the horizon", () => {
    expect(classify(0, -30, { topAngle: Math.PI / 9 }).vertical).toBe("below");
    fiber.frames = [];
    expect(classify(0, -30).vertical).toBe("center");
  });

  it("keeps sideAngle and topAngle independent", () => {
    const r = classify(50, 30, { sideAngle: 1 });
    expect(r.horizontal).toBe("front");
    expect(r.vertical).toBe("center");
  });
});

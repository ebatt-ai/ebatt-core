// @vitest-environment jsdom
/**
 * EBATT-389 Sprint 1 — SceneTargetProbe's contract (spec §5 cases 1-5, plus
 * three the plan's corrections demand: the AABB-centre rule (D4/F4), the
 * empty-box guard (R6), and the literal-string pin (R5)).
 *
 * Harness: `vi.mock("@react-three/fiber")` over a `vi.hoisted` state object,
 * rendered with @testing-library/react — the house idiom
 * (transparency-probe-register.test.tsx:18-30). `@react-three/test-renderer` is
 * absent from package.json by design and is NOT added. Because `useThree` is
 * stubbed, the scene and camera handed to the component are REAL three objects,
 * so the projection cases exercise the actual maths rather than a mock.
 *
 * `vitest.config.ts:6` sets `environment: "node"` globally with no
 * `environmentMatchGlobs`, so the jsdom pragma on line 1 is load-bearing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import React from "react";
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
} from "three";

import {
  SCENE_TARGET_PARAM,
  SCENE_TARGET_WINDOW_KEY,
  type SceneTarget,
} from "@/lib/3d/scene-target";

const fiber = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock("@react-three/fiber", () => ({
  useThree: (selector?: (s: Record<string, unknown>) => unknown) =>
    selector ? selector(fiber.state) : fiber.state,
}));

import SceneTargetProbe from "@/components/3d/canvas/SceneTargetProbe";

const SIZE = { width: 800, height: 600 };
const FOV_DEG = 50;
const CAMERA_DISTANCE = 10;

/** Reference values derived by hand from the textbook perspective projection,
 *  NOT by re-running the component's arithmetic:
 *    f      = 1 / tan(fov/2) = 1 / tan(25°)      = 2.1445069
 *    f/aspect (aspect = 800/600 = 4/3)           = 1.6083802
 *    ndcX   = worldX * (f/aspect) / distance
 *    cssX   = ((ndcX + 1) / 2) * 800,  cssY = ((1 - ndcY) / 2) * 600
 *  A point on the camera axis lands dead centre: (400, 300).
 *  A point 1 m to the +X side at 10 m: ndcX = 0.16083802 → cssX = 464.3352. */
const CSS_CENTRE = { x: 400, y: 300 };
const CSS_ONE_METRE_RIGHT_X = 464.3352;
const PIXEL_TOLERANCE = 1;

let scene: Scene;
let camera: PerspectiveCamera;

/** A named + tagged group holding one 0.5 m cube at `offset` in local space. */
function cabinetGroup(
  rackId: string,
  position: [number, number, number] = [0, 0, 0],
  meshOffset: [number, number, number] = [0, 0, 0],
): Group {
  const group = new Group();
  group.name = rackId;
  group.userData = { isSpatialCabinet: true };
  group.position.set(...position);
  const mesh = new Mesh(
    new BoxGeometry(0.5, 0.5, 0.5),
    new MeshBasicMaterial(),
  );
  mesh.position.set(...meshOffset);
  group.add(mesh);
  return group;
}

function readTargets(): SceneTarget[] {
  const reader = (
    window as unknown as Record<string, (() => SceneTarget[]) | undefined>
  )[SCENE_TARGET_WINDOW_KEY];
  if (!reader) throw new Error("the scene-target reader is not installed");
  return reader();
}

function winKey(): unknown {
  return (window as unknown as Record<string, unknown>)[
    SCENE_TARGET_WINDOW_KEY
  ];
}

beforeEach(() => {
  scene = new Scene();
  camera = new PerspectiveCamera(
    FOV_DEG,
    SIZE.width / SIZE.height,
    0.1,
    1000,
  );
  camera.position.set(0, 0, CAMERA_DISTANCE);
  camera.lookAt(0, 0, 0);
  // Without BOTH of these, Vector3.project reads a stale matrixWorldInverse /
  // projectionMatrix and every coordinate assertion below is meaningless.
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  fiber.state = { scene, camera, size: SIZE };
  // jsdom 29 forbids assigning window.location.search — replaceState is the
  // supported way to arm a query param.
  window.history.replaceState({}, "", `/?${SCENE_TARGET_PARAM}=1`);
});

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
  delete (window as unknown as Record<string, unknown>)[
    SCENE_TARGET_WINDOW_KEY
  ];
});

describe("SceneTargetProbe arming", () => {
  it("does not install the window reader when the query param is absent", () => {
    // THE PRODUCTION-SAFETY ASSERTION (spec §8.A): a normal visitor's session
    // must be byte-identical to today's — nothing is written to `window`.
    window.history.replaceState({}, "", "/");
    render(<SceneTargetProbe />);
    expect(winKey()).toBeUndefined();
  });

  it("installs the reader when ?sceneTargets=1 is present and deletes it on unmount", () => {
    const view = render(<SceneTargetProbe />);
    expect(typeof winKey()).toBe("function");
    view.unmount();
    expect(winKey()).toBeUndefined();
  });
});

describe("SceneTargetProbe projection", () => {
  it("projects a known world position to the expected CSS-pixel coordinate", () => {
    scene.add(cabinetGroup("RACK-CENTRE"));
    scene.updateMatrixWorld(true);
    render(<SceneTargetProbe />);

    const targets = readTargets();
    expect(targets).toHaveLength(1);
    expect(targets[0].rackId).toBe("RACK-CENTRE");
    expect(targets[0].x).toBeCloseTo(CSS_CENTRE.x, PIXEL_TOLERANCE);
    expect(targets[0].y).toBeCloseTo(CSS_CENTRE.y, PIXEL_TOLERANCE);
    expect(targets[0].ndcZ).toBeGreaterThan(-1);
    expect(targets[0].ndcZ).toBeLessThan(1);
  });

  it("reports ndcZ outside [-1, 1] for an object behind the camera, so callers can skip it", () => {
    // Camera sits at z = +10 looking toward the origin; z = +20 is behind it.
    scene.add(cabinetGroup("RACK-BEHIND", [0, 0, CAMERA_DISTANCE * 2]));
    scene.updateMatrixWorld(true);
    render(<SceneTargetProbe />);

    const targets = readTargets();
    expect(targets).toHaveLength(1);
    expect(Math.abs(targets[0].ndcZ)).toBeGreaterThan(1);
  });

  it("returns the world-AABB centre, not the group origin", () => {
    // D4/F4: OpenRack.tsx:91-96 puts its group origin at the rack BASE, so
    // getWorldPosition would project to the floor line — the exact miss this
    // spec exists to eliminate. The group sits at the world origin here, so
    // getWorldPosition would report the centre of the canvas (400 px); the AABB
    // centre must instead follow the child mesh out to 464.3 px.
    scene.add(cabinetGroup("RACK-OFFSET", [0, 0, 0], [1, 0, 0]));
    scene.updateMatrixWorld(true);
    render(<SceneTargetProbe />);

    const targets = readTargets();
    expect(targets).toHaveLength(1);
    expect(targets[0].x).toBeCloseTo(CSS_ONE_METRE_RIGHT_X, PIXEL_TOLERANCE);
    expect(targets[0].x).not.toBeCloseTo(CSS_CENTRE.x, PIXEL_TOLERANCE);
  });
});

/** Orthographic reference values, derived by hand (EBATT-600 #1436):
 *    frustum top = 300, zoom = 50  → visible half-height = 300 / 50 = 6 m
 *    a 1 m box at the origin spans y ∈ [-0.5, 0.5] → ndcY = ±0.5 / 6 = ±0.08333
 *    cssY = ((1 - ndcY) / 2) * 600 → top = 275, bottom = 325 (50 px tall).
 *  Orthographic projection is exact, so the ±1 px spec tolerance is generous. */
const CSS_ORTHO_TOP = 275;
const CSS_ORTHO_BOTTOM = 325;
const ORTHO_PX_TOLERANCE = 1;

describe("SceneTargetProbe vertical extent (EBATT-600 #1436)", () => {
  it("should report the orthographic on-screen top and bottom of a 1 m box", () => {
    const ortho = new OrthographicCamera(-400, 400, 300, -300, 0.1, 100);
    ortho.zoom = 50;
    ortho.position.set(0, 0, CAMERA_DISTANCE);
    ortho.lookAt(0, 0, 0);
    ortho.updateMatrixWorld(true);
    // Must follow the zoom write, or the projection matrix keeps zoom = 1.
    ortho.updateProjectionMatrix();
    fiber.state = { scene, camera: ortho, size: SIZE };
    const group = new Group();
    group.name = "RACK-ORTHO";
    group.userData = { isSpatialCabinet: true };
    group.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial()));
    scene.add(group);
    scene.updateMatrixWorld(true);
    render(<SceneTargetProbe />);

    const targets = readTargets();
    expect(targets).toHaveLength(1);
    expect(Math.abs(targets[0].top - CSS_ORTHO_TOP)).toBeLessThanOrEqual(ORTHO_PX_TOLERANCE);
    expect(Math.abs(targets[0].bottom - CSS_ORTHO_BOTTOM)).toBeLessThanOrEqual(ORTHO_PX_TOLERANCE);
    expect(
      Math.abs(targets[0].bottom - targets[0].top - (CSS_ORTHO_BOTTOM - CSS_ORTHO_TOP)),
    ).toBeLessThanOrEqual(ORTHO_PX_TOLERANCE);
  });

  it("should bracket the centre between top and bottom under perspective", () => {
    scene.add(cabinetGroup("RACK-CENTRE"));
    scene.updateMatrixWorld(true);
    render(<SceneTargetProbe />);

    const [t] = readTargets();
    expect(t.top).toBeLessThan(t.y);
    expect(t.y).toBeLessThan(t.bottom);
    expect(t.bottom - t.top).toBeGreaterThan(0);
  });
});

describe("SceneTargetProbe traversal filter", () => {
  it("returns one entry per tagged cabinet and none for an untagged named group", () => {
    // A name-only filter would be wrong: RoomEnvelope.tsx:47 is also a NAMED
    // group. Only the userData tag distinguishes a cabinet.
    const envelope = new Group();
    envelope.name = "RoomEnvelope";
    const wallMesh = new Mesh(new BoxGeometry(4, 3, 0.1), new MeshBasicMaterial());
    envelope.add(wallMesh);
    scene.add(envelope);
    scene.add(cabinetGroup("RACK-1", [-1, 0, 0]));
    scene.add(cabinetGroup("RACK-2", [1, 0, 0]));
    scene.updateMatrixWorld(true);
    render(<SceneTargetProbe />);

    const targets = readTargets();
    expect(targets.map((t) => t.rackId).sort()).toEqual(["RACK-1", "RACK-2"]);
  });

  it("skips a tagged group with no geometry rather than reporting the world origin", () => {
    // R6: Box3.setFromObject on an empty group yields an empty box whose
    // getCenter is (0,0,0) — a false target dead centre of the canvas that
    // would grab nothing. The isEmpty() guard must drop it.
    const empty = new Group();
    empty.name = "RACK-EMPTY";
    empty.userData = { isSpatialCabinet: true };
    scene.add(empty);
    scene.add(cabinetGroup("RACK-REAL", [1, 0, 0]));
    scene.updateMatrixWorld(true);
    render(<SceneTargetProbe />);

    const targets = readTargets();
    expect(targets.map((t) => t.rackId)).toEqual(["RACK-REAL"]);
  });
});

describe("SceneTargetProbe wire contract", () => {
  it("pins the literal strings the Playwright spec bridges through page.evaluate", () => {
    // R5: drag-edit.runtime.spec.ts reads the window key inside a
    // page.evaluate, so a silent rename fails as a mystery "0 targets" rather
    // than a compile error.
    expect(SCENE_TARGET_WINDOW_KEY).toBe("__ebattSceneTargets");
    expect(SCENE_TARGET_PARAM).toBe("sceneTargets");
  });
});

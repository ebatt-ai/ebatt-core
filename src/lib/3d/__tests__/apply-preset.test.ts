/**
 * EBATT-600 (#1436): applyPreset routes the ortho fit zoom through controls.zoomTo. The fake
 * mimics camera-controls 3.1.2: zoomTo clamps at call time, update() copies the internal zoom
 * onto camera.zoom. Expected zooms are hand-derived for a 1280 × 800 frustum.
 */
import { describe, expect, it, vi } from "vitest";
import { OrthographicCamera, PerspectiveCamera, Vector3, type Camera, type Sphere } from "three";

import { applyPreset, orthoFrame, ROOM_FIT_PADDING, roomFitSphere, type PresetControls } from "../apply-preset";
import {
  FRONT_ELEVATION_PRESET, getPresetByName, RACK_3D_PRESET, rack3dPose, type CameraPreset, type SceneBounds, type SceneFocus,
} from "../camera-presets";

const MIN_ZOOM = 0.4;
const ROOM: SceneBounds = { length: 8, width: 6, height: 3 };
const RACK: SceneBounds = { ...ROOM, focus: { center: [1, 1.6, -2.7], widthM: 0.6, heightM: 0.5834, depthM: 0.45, rotation: 0 } };
/** 800 / (0.5834 × 1.1). */
const RACK_ZOOM = 1246.6;

type Deferred = { promise: Promise<void>; resolve: () => void };
function deferred(): Deferred {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

type ZoomCall = { zoom: number; transition: boolean | undefined; maxZoomAtCall: number };
type LookAtArgs = Parameters<PresetControls["setLookAt"]>;
type Fake = PresetControls & {
  log: string[]; zoomCalls: ZoomCall[]; lookAtCalls: LookAtArgs[]; spheres: Sphere[]; update: () => void; lookAt: Deferred | null;
};

function makeFakeControls(initialMaxZoom: number, camera: Camera & { zoom: number }): Fake {
  let maxZoom = initialMaxZoom;
  let zoom = camera.zoom;
  const fake: Fake = {
    log: [],
    zoomCalls: [],
    lookAtCalls: [],
    spheres: [],
    lookAt: null,
    get maxZoom(): number { return maxZoom; },
    set maxZoom(v: number) { fake.log.push(`maxZoom=${v}`); maxZoom = v; },
    setLookAt: (...args) => {
      fake.log.push("setLookAt");
      fake.lookAtCalls.push(args);
      return fake.lookAt ? fake.lookAt.promise : Promise.resolve();
    },
    zoomTo: (z, transition) => {
      fake.log.push("zoomTo");
      fake.zoomCalls.push({ zoom: z, transition, maxZoomAtCall: maxZoom });
      zoom = Math.min(Math.max(z, MIN_ZOOM), maxZoom);
      return Promise.resolve();
    },
    fitToSphere: (sphere) => {
      fake.log.push("fitToSphere");
      fake.spheres.push(sphere.clone());
      return Promise.resolve([]);
    },
    update: () => {
      camera.zoom = zoom;
      if ("updateProjectionMatrix" in camera) (camera as OrthographicCamera).updateProjectionMatrix();
    },
  };
  return fake;
}

function ortho(): OrthographicCamera {
  const camera = new OrthographicCamera(-640, 640, 400, -400);
  camera.zoom = 100;
  camera.updateProjectionMatrix();
  return camera;
}

function preset(name: string): CameraPreset {
  const p = getPresetByName(name);
  if (!p) throw new Error(`preset ${name} missing`);
  return p;
}

describe("applyPreset (EBATT-600)", () => {
  it("should zoom Front elevation through zoomTo after raising the ceiling", async () => {
    const camera = ortho();
    const fake = makeFakeControls(500, camera);
    await applyPreset(FRONT_ELEVATION_PRESET, RACK, fake, () => undefined, camera);

    expect(fake.zoomCalls).toHaveLength(1);
    expect(fake.zoomCalls[0].zoom).toBeCloseTo(RACK_ZOOM, 0);
    expect(fake.zoomCalls[0].transition).toBe(true);
    expect(fake.zoomCalls[0].maxZoomAtCall).toBeGreaterThanOrEqual(RACK_ZOOM);
    expect(fake.log.findIndex((e) => e.startsWith("maxZoom="))).toBeLessThan(fake.log.indexOf("zoomTo"));
    expect(fake.log.findIndex((e) => e.startsWith("maxZoom="))).toBeGreaterThanOrEqual(0);
    expect(camera.zoom).toBe(100);

    fake.update();
    expect(camera.zoom).toBeCloseTo(RACK_ZOOM, 0);
    expect((0.5834 * camera.zoom) / 800).toBeCloseTo(1 / 1.1, 3);
  });

  it.each([
    ["front", 123.077],
    ["side", 164.103],
    ["plan", 102.564],
    ["section", 164.103],
  ])("should fit the %s room preset at zoom %d", async (name, expected) => {
    const camera = ortho();
    const fake = makeFakeControls(500, camera);
    await applyPreset(preset(name), ROOM, fake, () => undefined, camera);
    expect(fake.zoomCalls).toHaveLength(1);
    expect(fake.zoomCalls[0].zoom).toBeCloseTo(expected, 2);
    expect(fake.log.some((e) => e.startsWith("maxZoom="))).toBe(false);
  });

  it("should never lower the ceiling", async () => {
    const camera = ortho();
    const fake = makeFakeControls(5000, camera);
    await applyPreset(FRONT_ELEVATION_PRESET, RACK, fake, () => undefined, camera);
    expect(fake.maxZoom).toBe(5000);
    expect(fake.log.some((e) => e.startsWith("maxZoom="))).toBe(false);
  });

  it("should start the zoom transition while the pose transition is still pending", async () => {
    const camera = ortho();
    const fake = makeFakeControls(500, camera);
    fake.lookAt = deferred();
    let settled = false;
    const run = applyPreset(preset("front"), ROOM, fake, () => undefined, camera).then(() => { settled = true; });
    await Promise.resolve();

    expect(fake.log).toContain("zoomTo");
    expect(settled).toBe(false);

    fake.lookAt.resolve();
    await run;
    expect(settled).toBe(true);
  });

  it("should invalidate exactly once, after both transitions resolve", async () => {
    const camera = ortho();
    const fake = makeFakeControls(500, camera);
    fake.lookAt = deferred();
    const invalidate = vi.fn();
    const run = applyPreset(FRONT_ELEVATION_PRESET, RACK, fake, invalidate, camera);
    await Promise.resolve();
    expect(invalidate).not.toHaveBeenCalled();

    fake.lookAt.resolve();
    await run;
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it("should keep the perspective path: setLookAt then fitToSphere", async () => {
    const camera = ortho();
    const fake = makeFakeControls(500, camera);
    await applyPreset(preset("isometric"), ROOM, fake, () => undefined, camera);
    expect(fake.log).toEqual(["setLookAt", "fitToSphere"]);
  });

  it("should apply only the pose for an ortho preset on a perspective camera", async () => {
    const camera = new PerspectiveCamera();
    const fake = makeFakeControls(500, camera);
    await applyPreset(preset("front"), ROOM, fake, () => undefined, camera);
    expect(fake.log).toEqual(["setLookAt"]);
  });
});

/** RACK's focus, narrowed (throws rather than `!`). */
function rackFocus(): SceneFocus {
  if (!RACK.focus) throw new Error("RACK has no focus");
  return RACK.focus;
}

/** Camera-to-target distance of a recorded setLookAt call. */
function lookAtDistance(args: LookAtArgs): number {
  const [px, py, pz, tx, ty, tz] = args;
  return Math.hypot(px - tx, py - ty, pz - tz);
}

describe("applyPreset Rack 3D (EBATT-609)", () => {
  it("should set the exact box-fit pose once through setLookAt, with no fitToSphere (case 8)", async () => {
    const camera = new PerspectiveCamera(50, 1.6);
    const fake = makeFakeControls(500, camera);
    const invalidate = vi.fn();
    await applyPreset(RACK_3D_PRESET, RACK, fake, invalidate, camera);

    expect(fake.log).toEqual(["setLookAt"]);
    const pose = rack3dPose(rackFocus(), 50, 1.6);
    const expected = [...pose.position, ...pose.target];
    const args = fake.lookAtCalls[0];
    expected.forEach((v, i) => expect(args[i]).toBeCloseTo(v, 9));
    expect(args[6]).toBe(true);
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it("should fit with the effective fov, backing off further when the camera is zoomed (case 9)", async () => {
    const base = new PerspectiveCamera(50, 1.6);
    const baseFake = makeFakeControls(500, base);
    await applyPreset(RACK_3D_PRESET, RACK, baseFake, () => undefined, base);

    const camera = new PerspectiveCamera(50, 1.6);
    camera.zoom = 2;
    camera.updateProjectionMatrix();
    const fake = makeFakeControls(500, camera);
    await applyPreset(RACK_3D_PRESET, RACK, fake, () => undefined, camera);

    const pose = rack3dPose(rackFocus(), camera.getEffectiveFOV(), 1.6);
    const want = Math.hypot(...pose.position.map((v, i) => v - pose.target[i]));
    expect(lookAtDistance(fake.lookAtCalls[0])).toBeCloseTo(want, 9);
    expect(lookAtDistance(fake.lookAtCalls[0])).toBeGreaterThan(lookAtDistance(baseFake.lookAtCalls[0]));
  });

  it("should keep the room path for Rack 3D on bounds without a focus (case 10)", async () => {
    const camera = new PerspectiveCamera(50, 1.6);
    const fake = makeFakeControls(500, camera);
    await applyPreset(RACK_3D_PRESET, ROOM, fake, () => undefined, camera);
    expect(fake.log).toEqual(["setLookAt", "fitToSphere"]);
    expect(fake.spheres[0].radius).toBeCloseTo(roomFitSphere(ROOM).radius, 9);
  });

  it("should keep the room path, without throwing, for Rack 3D on an orthographic camera (case 11)", async () => {
    const camera = ortho();
    const fake = makeFakeControls(500, camera);
    await expect(applyPreset(RACK_3D_PRESET, RACK, fake, () => undefined, camera)).resolves.toBeUndefined();
    expect(fake.log).toEqual(["setLookAt", "fitToSphere"]);
  });
});

describe("orthoFrame (moved from SceneController, EBATT-600)", () => {
  it("should pick the room axes per preset with padding 1.3", () => {
    expect(orthoFrame(preset("plan"), ROOM)).toEqual({ width: 8, height: 6, padding: 1.3 });
    expect(orthoFrame(preset("front"), ROOM)).toEqual({ width: 8, height: 3, padding: 1.3 });
    expect(orthoFrame(FRONT_ELEVATION_PRESET, ROOM)).toEqual({ width: 8, height: 3, padding: 1.3 });
    expect(orthoFrame(preset("side"), ROOM)).toEqual({ width: 6, height: 3, padding: 1.3 });
    expect(orthoFrame(preset("section"), ROOM)).toEqual({ width: 6, height: 3, padding: 1.3 });
  });

  it("should frame the rack in Front elevation with padding 1.1", () => {
    expect(orthoFrame(FRONT_ELEVATION_PRESET, RACK)).toEqual({ width: 0.6, height: 0.5834, padding: 1.1 });
  });
});

describe("roomFitSphere (EBATT-BUGFIX-1339)", () => {
  const ROOMS: [number, number, number][] = [[6, 4, 3], [8, 6, 3], [12, 3, 3], [3, 3, 4]];

  /** The 8 room-box corners from the RoomEnvelope geometry: x ±L/2, y 0..H, z ±W/2. */
  function corners(l: number, w: number, h: number): Vector3[] {
    return [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new Vector3(
      i & 1 ? l / 2 : -l / 2, i & 2 ? h : 0, i & 4 ? w / 2 : -w / 2,
    ));
  }

  it.each(ROOMS)("should enclose all 8 room corners of a %s×%s×%s room", (l, w, h) => {
    const s = roomFitSphere({ length: l, width: w, height: h });
    expect(s.center.distanceTo(new Vector3(0, h / 2, 0))).toBeLessThan(1e-12);
    for (const c of corners(l, w, h)) expect(c.distanceTo(s.center)).toBeLessThanOrEqual(s.radius);
  });

  it.each(ROOMS)("should use a radius of ROOM_FIT_PADDING × the half-diagonal for %s×%s×%s", (l, w, h) => {
    const s = roomFitSphere({ length: l, width: w, height: h });
    expect(s.radius).toBeCloseTo(ROOM_FIT_PADDING * 0.5 * Math.hypot(l, w, h), 9);
  });

  it("should pin ROOM_FIT_PADDING at 1.05", () => {
    expect(ROOM_FIT_PADDING).toBe(1.05);
  });

  it("should fit roomFitSphere after setLookAt for isometric on a perspective camera", async () => {
    const camera = new PerspectiveCamera(50, 1.6);
    const fake = makeFakeControls(500, camera);
    await applyPreset(preset("isometric"), ROOM, fake, () => undefined, camera);
    expect(fake.log).toEqual(["setLookAt", "fitToSphere"]);
    expect(fake.spheres).toHaveLength(1);
    expect(fake.spheres[0].center.equals(roomFitSphere(ROOM).center)).toBe(true);
    expect(fake.spheres[0].radius).toBeCloseTo(roomFitSphere(ROOM).radius, 9);
  });
});

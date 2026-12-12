/**
 * EBATT-BUGFIX-1339 §8.A Runtime Acceptance (#1339): the isometric preset, and Rack 3D without a
 * rack focus (the same applyPreset branch and pose), frame the whole room box at 1280 × 800.
 * Drives the shipped applyPreset with the REAL camera-controls 3.1.2 and a REAL three
 * PerspectiveCamera under tsx (the RA-600 / RA-609 harness): no vitest, no mocks.
 *
 * Legs (browser-free):
 *   RA-1339a  per room (6×4×3, 8×6×3, 12×3×3, 3×3×4 m): applyPreset(isometric) on
 *             PerspectiveCamera(50, 1280/800) with the Controls.tsx limits, pumped to rest and 60
 *             frames past it; all 8 room-box corners (RoomEnvelope.tsx geometry, not roomFitSphere)
 *             project to |x| ≤ 1, |y| ≤ 1, −1 < z < 1, and the room spans ≥ 50 % of the frame
 *             height. Harness control: the pre-fix 0.6·maxDim sphere crops the 3×3×4 room.
 *   RA-1339b  the same corner check for RACK_3D_PRESET on focus-less bounds; the settled camera
 *             sits within 1e-3 m of the RA-1339a pose for the same room.
 *   RA-1339c  anonymous GET /design-studio → 200 text/html.
 *
 * Writes: nothing (GET-only, no metered call).
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-bugfix-1339-iso-framing
 * Exit 0 = every leg passed; exit 1 = at least one leg failed.
 */
import * as THREE from "three";
import CameraControls from "camera-controls";

import { probeFetch } from "./lib/probe-fetch";
import { applyPreset } from "../src/lib/3d/apply-preset";
import { getPresetByName, RACK_3D_PRESET, type CameraPreset, type SceneBounds } from "../src/lib/3d/camera-presets";

export {};

/** Node has no DOMRect; camera-controls builds two in its constructor (verify-ebatt-600-ortho-preset-zoom.ts). */
class DOMRectStub {
  constructor(public x = 0, public y = 0, public width = 0, public height = 0) {}
}
const domGlobals = globalThis as { DOMRect?: unknown };
domGlobals.DOMRect ??= DOMRectStub;
CameraControls.install({ THREE });

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const VIEW = { width: 1280, height: 800 }; // ADR-035 capture frame
const FOV_DEG = 50; // BatterySceneCanvas PERSP_DEFAULTS
const FRAME_S = 1 / 60;
const MAX_FRAMES = 1200;
const EXTRA_FRAMES = 60; // #1436: the pose must survive camera-controls after rest
const POS_TOL_M = 1e-3;
const MIN_ROOM_HEIGHT_FRACTION = 0.5; // reviewer VISUAL-SHADOW bar: not excessively small
const ROOMS: [l: number, w: number, h: number][] = [[6, 4, 3], [8, 6, 3], [12, 3, 3], [3, 3, 4]];

type Check = [label: string, ok: boolean, detail?: string];
type Frame = { inside: boolean; worst: THREE.Vector3; span: number };

let failures = 0;
const isoPositions = new Map<string, THREE.Vector3>();

/** One `PASS  RA-1339x — …` / `FAIL  RA-1339x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  let checks: Check[];
  try {
    checks = await run();
  } catch (e: unknown) {
    checks = [["leg ran", false, e instanceof Error ? e.message : String(e)]];
  }
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

/** PerspectiveCamera(50, 1280/800) at the canvas default (3,3,3) + the Controls.tsx limits. */
function rig(): { camera: THREE.PerspectiveCamera; controls: CameraControls } {
  const camera = new THREE.PerspectiveCamera(FOV_DEG, VIEW.width / VIEW.height, 0.1, 1000);
  camera.position.set(3, 3, 3);
  const controls = new CameraControls(camera);
  controls.minDistance = 0.4;
  controls.maxDistance = 15;
  controls.minPolarAngle = 0;
  controls.maxPolarAngle = Math.PI / 2;
  return { camera, controls };
}

/** Pumps `controls.update` until `transition` resolves, then EXTRA_FRAMES more (the RA-609 settledRack3d loop). */
async function settle(camera: THREE.PerspectiveCamera, controls: CameraControls, transition: Promise<unknown>): Promise<void> {
  let done = false;
  const tracked = transition.then(() => { done = true; });
  for (let i = 0; i < MAX_FRAMES && !done; i++) {
    controls.update(FRAME_S);
    await new Promise((r) => setImmediate(r));
  }
  if (!done) throw new Error(`camera-controls did not rest within ${MAX_FRAMES} frames`);
  await tracked;
  for (let i = 0; i < EXTRA_FRAMES; i++) controls.update(FRAME_S);
  camera.updateMatrixWorld();
}

/** The shipped applyPreset on a fresh rig, settled. */
async function settled(preset: CameraPreset, bounds: SceneBounds): Promise<THREE.PerspectiveCamera> {
  const { camera, controls } = rig();
  await settle(camera, controls, applyPreset(preset, bounds, controls, () => undefined, camera));
  return camera;
}

/** RoomEnvelope.tsx: floor plane at y≈0, walls at x = ±L/2 and z = ±W/2, height H. Independent of roomFitSphere. */
function roomCorners(l: number, w: number, h: number): THREE.Vector3[] {
  return [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? l / 2 : -l / 2, i & 2 ? h : 0, i & 4 ? w / 2 : -w / 2));
}

/** Projects the 8 room corners; worst = the corner with the largest max(|x|, |y|) in NDC. */
function frameCheck(camera: THREE.Camera, l: number, w: number, h: number): Frame {
  let [inside, worst, minY, maxY] = [true, new THREE.Vector3(), Infinity, -Infinity];
  for (const corner of roomCorners(l, w, h)) {
    const p = corner.clone().project(camera);
    inside &&= Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1 && p.z > -1 && p.z < 1;
    if (Math.max(Math.abs(p.x), Math.abs(p.y)) > Math.max(Math.abs(worst.x), Math.abs(worst.y))) worst = p;
    [minY, maxY] = [Math.min(minY, p.y), Math.max(maxY, p.y)];
  }
  return { inside, worst, span: (maxY - minY) / 2 };
}

const ndc = (p: THREE.Vector3): string => `worst corner NDC (${p.x.toFixed(3)}, ${p.y.toFixed(3)}, ${p.z.toFixed(3)})`;
const label = ([l, w, h]: [number, number, number]): string => `${l}×${w}×${h}`;

function isometric(): CameraPreset {
  const p = getPresetByName("isometric");
  if (!p) throw new Error("isometric preset missing");
  return p;
}

/** The pre-fix maths (setLookAt to the iso pose, then a 0.6·maxDim sphere) on a 3×3×4 room: must crop. */
async function preFixControl(): Promise<Check> {
  const { camera, controls } = rig();
  const fit = controls.setLookAt(4, 4, 4, 0, 2, 0, true)
    .then(() => controls.fitToSphere(new THREE.Sphere(new THREE.Vector3(0, 2, 0), 0.6 * 4), true));
  await settle(camera, controls, fit);
  const f = frameCheck(camera, 3, 3, 4);
  return ["control: the pre-fix 0.6·maxDim sphere crops the 3×3×4 room (harness detects #1339)", !f.inside, ndc(f.worst)];
}

async function legA(): Promise<Check[]> {
  const checks: Check[] = [];
  for (const room of ROOMS) {
    const [length, width, height] = room;
    const camera = await settled(isometric(), { length, width, height });
    isoPositions.set(label(room), camera.position.clone());
    const f = frameCheck(camera, length, width, height);
    checks.push(
      [`${label(room)}: all 8 room corners inside the frame`, f.inside, `${ndc(f.worst)}, distance ${camera.position.distanceTo(new THREE.Vector3(0, height / 2, 0)).toFixed(3)} m`],
      [`${label(room)}: room spans ≥ ${MIN_ROOM_HEIGHT_FRACTION * 100} % of the ${VIEW.height} px frame height`,
        f.span >= MIN_ROOM_HEIGHT_FRACTION, `${(f.span * 100).toFixed(1)} %`],
    );
  }
  checks.push(await preFixControl());
  return checks;
}

async function legB(): Promise<Check[]> {
  const checks: Check[] = [];
  for (const room of ROOMS) {
    const [length, width, height] = room;
    const camera = await settled(RACK_3D_PRESET, { length, width, height });
    const f = frameCheck(camera, length, width, height);
    const iso = isoPositions.get(label(room));
    const drift = iso ? camera.position.distanceTo(iso) : Number.NaN;
    checks.push(
      [`${label(room)}: all 8 room corners inside the frame`, f.inside, ndc(f.worst)],
      [`${label(room)}: settled within ${POS_TOL_M} m of the isometric pose`, drift <= POS_TOL_M,
        iso ? `drift ${drift.toExponential(2)} m` : "no RA-1339a pose"],
    );
  }
  return checks;
}

async function legC(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/design-studio`, undefined, { label: "ebatt-bugfix-1339 GET /design-studio", retries: 0 });
  const type = r.headers.get("content-type") ?? "";
  return [["status 200", r.status === 200, `got ${r.status}`], ["content-type text/html", type.includes("text/html"), type]];
}

async function main(): Promise<void> {
  console.log(`EBATT-BUGFIX-1339 §8.A isometric framing probe against ${BASE_URL} (real camera-controls + three for RA-1339a/b)`);
  await leg("RA-1339a", "isometric frames all 8 room corners at 1280×800", legA);
  await leg("RA-1339b", "Rack 3D without a rack focus frames all 8 room corners", legB);
  await leg("RA-1339c", "anonymous GET /design-studio returns 200 text/html", legC);
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
  console.log("all EBATT-BUGFIX-1339 legs passed");
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-1339 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});

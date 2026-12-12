/**
 * EBATT-609 §8.A Runtime Acceptance: a manual equipment Generate opens on Rack 3D, the
 * perspective 3/4 view box-fitted on the rack. Runs the client's own runEquipmentGeneratePath
 * against a REAL Workers preview (opennextjs-cloudflare preview + the local D1 migrated by
 * e2e-runtime-acceptance.yml), then drives the shipped applyPreset with the REAL camera-controls
 * 3.1.2 and a REAL three PerspectiveCamera under tsx (the RA-600 harness): no vitest, no mocks.
 *
 * Legs (browser-free; every metered POST is anonymous: no Origin, no Cookie, no retry):
 *   RA-609a  GET /api/v1/components?review_status=all → 200 with rows; then, for wall-12u-600
 *            and floor-42u-800, runEquipmentGeneratePath(ctx, "manual", …) through a fetch shim:
 *            both POSTs 2xx, no error, one scene with one equipmentRack unit of the profile, the
 *            ADR-035 invariants hold, and the recorded call order is setSceneData →
 *            setCameraType("perspective") → setActivePreset(RACK_3D_PRESET) → onSceneCommitted.
 *   RA-609b  per RA-609a scene: presetsFor ends [Front elevation, Rack 3D]; applyPreset(Rack 3D)
 *            on PerspectiveCamera(50, 1280/800) with the Controls.tsx limits, pumped to rest and
 *            60 frames past it, holds rack3dPose (1e-3 m), 35° ± 0.5° toward rack-local −X, 20°
 *            ± 0.5° up, target = focus centre; the rack mesh AABB (EquipmentRack.tsx's group)
 *            projects fully inside the frame at ≥ 60 % of the 800 px height.
 *   RA-609c  anonymous GET /design-studio → 200 text/html.
 *   RA-609B1 Tester-run (RACK3D_BROWSER=1): scripts/lib/ebatt-609-rack-3d-browser-leg.ts.
 *
 * Writes: four anon_calc_quota rows per run (two `equipmentrack`, two `spatial`). Nothing else.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-609-rack-3d
 * Exit 0 = every leg passed (or RA-609B1 skipped); exit 1 = at least one leg failed.
 */
import * as THREE from "three";
import CameraControls from "camera-controls";

import { probeFetch, resolveTimeoutMs, withConnectionClose } from "./lib/probe-fetch";
import { rack3dBrowserLeg } from "./lib/ebatt-609-rack-3d-browser-leg";
import { applyPreset } from "../src/lib/3d/apply-preset";
import {
  FRONT_ELEVATION_PRESET, RACK_3D_AZIMUTH_RAD, RACK_3D_ELEVATION_RAD, RACK_3D_PRESET, presetsFor, rack3dPose,
  sceneBoundsFor, type SceneFocus,
} from "../src/lib/3d/camera-presets";
import { DEFAULT_CLEARANCES } from "../src/lib/3d/cabinet-templates";
import { equipmentRackMeshes } from "../src/lib/3d/equipment-rack-geometry";
import { checkSceneInvariants } from "../src/lib/3d/scene-invariants";
import type { SceneData } from "../src/lib/3d/scene-types";
import type { PowerComponentInput } from "../src/lib/components/types";
import type { FormState } from "../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import { INITIAL_EQUIPMENT_FORM } from "../src/app/room-layout-3d/equipment-mode";
import { runEquipmentGeneratePath, type EquipmentGenerateContext } from "../src/app/room-layout-3d/generate-paths/equipment-generate";

export {};

/** Node has no DOMRect; camera-controls builds two in its constructor (verify-ebatt-600-ortho-preset-zoom.ts). */
class DOMRectStub {
  constructor(public x = 0, public y = 0, public width = 0, public height = 0) {}
}
const domGlobals = globalThis as { DOMRect?: unknown };
domGlobals.DOMRect ??= DOMRectStub;
CameraControls.install({ THREE });

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const VIEW = { width: 1280, height: 800 }; // ADR-035 capture frame
const FOV_DEG = 50; // BatterySceneCanvas PERSP_DEFAULTS
const FRAME_S = 1 / 60;
const MAX_FRAMES = 1200;
const EXTRA_FRAMES = 60; // #1436: the pose must survive camera-controls after rest
const POS_TOL_M = 1e-3;
const ANGLE_TOL_DEG = 0.5;
const MIN_RACK_HEIGHT_FRACTION = 0.6;
const PROFILES = ["wall-12u-600", "floor-42u-800"] as const;
/** RA-602b's equipment shape (scripts/verify-eq3d-rack-depth.ts:144-145) on the 0080 rows. */
const ID = {
  module: "eltek-flatpack-s-48-1800-he",
  shelf: "eltek-flatpack-s-shelf-1u-19in-6pos",
  dist: "eltek-dist-1u-19in-12way-mcb-single",
} as const;
/** INITIAL_FORM's values, copied from verify-ebatt-605-mode-keep-runtime.ts BASE_FORM (no value
 *  import from the "use client" panel), with the RA-602b 8 × 6 × 3 m room. */
const BASE_FORM: FormState = {
  roomLength: "8", roomWidth: "6", roomHeight: "3", cabinetId: "", batteryWidth: "137", batteryDepth: "228",
  batteryHeight: "213", batteryCount: "8", terminalClearance: String(DEFAULT_CLEARANCES.above_terminals),
  batteryNominalVoltage: "2", batteryWeightKg: "", cabinetMode: "library", customCabinetWidth: "800",
  customCabinetDepth: "600", customCabinetHeight: "2000", customWallThickness: "3", customCompartments: "1",
  clearancePreset: "utility_standard", sectorPreset: "balanced", designMode: "equipment", rackFrameId: "",
  seismicRequirement: "", includeCharger: false, rearClearance: String(DEFAULT_CLEARANCES.rear),
  sideClearance: String(DEFAULT_CLEARANCES.side), betweenBlocks: String(DEFAULT_CLEARANCES.between_blocks),
  shelfThickness: String(DEFAULT_CLEARANCES.shelf_thickness),
};
const formFor = (profileId: string): FormState => ({
  ...BASE_FORM,
  equipment: { ...INITIAL_EQUIPMENT_FORM, profileId, rectificationKw: "6", voltageDc: "48", redundancy: "n+1",
    moduleComponentId: ID.module, subrackComponentId: ID.shelf, panelQuantities: { [ID.dist]: "1" } },
});

type Check = [label: string, ok: boolean, detail?: string];
type Event = [name: string, arg: unknown];

let failures = 0;
const scenes: [profileId: string, scene: SceneData][] = [];

/** One `PASS  RA-609x — …` / `FAIL  RA-609x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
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

/** Copied from scripts/lib/ebatt-608-generate-shim.ts:22-37 (module-private there): resolves the
 *  client's relative URLs against BASE_URL and forwards method/headers/body only — no Origin, no
 *  Cookie, no retry. Restores the native fetch before returning. */
async function withPreviewFetch<T>(calls: [string, number][], run: () => Promise<T>): Promise<T> {
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const res = await nativeFetch(new URL(String(input), BASE_URL), {
      method: init?.method, headers: withConnectionClose(init?.headers), body: init?.body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    calls.push([String(input), res.status]);
    return res;
  }) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = nativeFetch;
  }
}

/** A recording ctx (project null: the commit skips the patch). Every observed setter lands in `log`, in order. */
function probeCtx(form: FormState, rows: PowerComponentInput[], log: Event[]): EquipmentGenerateContext {
  const noop = (): void => undefined;
  const rec = (name: string) => (arg: unknown): void => { log.push([name, arg]); };
  return {
    form, setError: rec("setError"), setLoading: noop, setRegenerating: noop,
    manualInFlightRef: { current: true }, runSeqRef: { current: 1 }, setResult: noop, setSelectedIndex: noop,
    setAnonQuota: noop, setSceneData: rec("setSceneData"), onSceneCommitted: rec("onSceneCommitted"),
    setCameraType: rec("setCameraType"), setActivePreset: rec("setActivePreset"),
    project: null, patchContextDebounced: noop, currentClearances: DEFAULT_CLEARANCES, ventPorts: [],
    restoreConsumedRef: { current: false }, persistedIndexRef: { current: null }, selectedIndexRef: { current: 0 },
    equipmentComponentsRef: { current: rows }, equipmentRebridgeRef: { current: null },
  };
}

async function legA(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/api/v1/components?review_status=all`, undefined, { label: "ebatt-609 GET components" });
  const rows = r.status === 200
    ? (JSON.parse(r.text) as { result?: { components?: PowerComponentInput[] } }).result?.components ?? []
    : [];
  const checks: Check[] = [["catalogue 200 with rows", rows.length > 0, `status ${r.status}, ${rows.length} rows`]];
  if (rows.length === 0) return checks;
  for (const profileId of PROFILES) {
    const log: Event[] = [];
    const calls: [string, number][] = [];
    await withPreviewFetch(calls, () => runEquipmentGeneratePath(probeCtx(formFor(profileId), rows, log), "manual", new AbortController(), 1));
    const errors = log.filter(([n, a]) => n === "setError" && a != null);
    const committed = log.filter(([n, a]) => n === "setSceneData" && a != null).map(([, a]) => a as SceneData);
    const scene = committed.length === 1 ? committed[0] : null;
    const units = scene?.cabinets ?? [];
    const unit = units.length === 1 && units[0].kind === "equipmentRack" ? units[0] : null;
    const issues = scene ? checkSceneInvariants(scene, { count: 1 }) : ["no scene"];
    const order = log.filter(([n]) => n !== "setError").map(([n, a]) => (n === "setCameraType" ? `${n}(${String(a)})` : n));
    const presetArg = log.find(([n]) => n === "setActivePreset")?.[1];
    if (scene && unit) scenes.push([profileId, scene]);
    checks.push(
      [`${profileId}: both POSTs 2xx`, calls.length === 2 && calls.every(([, s]) => s >= 200 && s < 300), JSON.stringify(calls)],
      [`${profileId}: no setError message`, errors.length === 0, JSON.stringify(errors.map(([, a]) => a))],
      [`${profileId}: one scene, one equipmentRack unit of the profile`, unit?.elevation.profileId === profileId,
        `scenes ${committed.length}, kinds ${JSON.stringify(units.map((c) => c.kind))}`],
      [`${profileId}: checkSceneInvariants = []`, issues.length === 0, JSON.stringify(issues)],
      [`${profileId}: setSceneData → setCameraType("perspective") → setActivePreset → onSceneCommitted`,
        JSON.stringify(order) === JSON.stringify(["setSceneData", "setCameraType(perspective)", "setActivePreset", "onSceneCommitted"]),
        order.join(" → ")],
      [`${profileId}: setActivePreset received RACK_3D_PRESET (identity)`, presetArg === RACK_3D_PRESET,
        (presetArg as { name?: string } | undefined)?.name ?? String(presetArg)],
    );
  }
  return checks;
}

/** PerspectiveCamera(50, 1280/800) + the Controls.tsx:65-74 limits; Rack 3D applied, pumped to rest, then EXTRA_FRAMES more. */
async function settledRack3d(scene: SceneData): Promise<{ camera: THREE.PerspectiveCamera; target: THREE.Vector3 }> {
  const camera = new THREE.PerspectiveCamera(FOV_DEG, VIEW.width / VIEW.height, 0.1, 1000);
  camera.position.set(3, 3, 3);
  const controls = new CameraControls(camera);
  controls.minDistance = 0.4;
  controls.maxDistance = 15;
  controls.minPolarAngle = 0;
  controls.maxPolarAngle = Math.PI / 2;
  let done = false;
  const applied = applyPreset(RACK_3D_PRESET, sceneBoundsFor(scene), controls, () => undefined, camera).then(() => { done = true; });
  for (let i = 0; i < MAX_FRAMES && !done; i++) {
    controls.update(FRAME_S);
    await new Promise((r) => setImmediate(r));
  }
  if (!done) throw new Error(`camera-controls did not rest within ${MAX_FRAMES} frames`);
  await applied;
  for (let i = 0; i < EXTRA_FRAMES; i++) controls.update(FRAME_S);
  camera.updateMatrixWorld();
  return { camera, target: controls.getTarget(new THREE.Vector3()) };
}

/** Signed azimuth from the rack front normal toward rack-local −X, and elevation, of the camera (degrees). */
function cameraAngles(camera: THREE.Camera, focus: SceneFocus): [azimuth: number, elevation: number] {
  const [cx, cy, cz] = focus.center;
  const d = new THREE.Vector3().subVectors(camera.position, new THREE.Vector3(cx, cy, cz));
  const r = focus.rotation;
  const front = d.x * Math.sin(r) + d.z * Math.cos(r);
  const minusX = -d.x * Math.cos(r) + d.z * Math.sin(r);
  return [THREE.MathUtils.radToDeg(Math.atan2(minusX, front)), THREE.MathUtils.radToDeg(Math.atan2(d.y, Math.hypot(d.x, d.z)))];
}

/** EquipmentRack.tsx:26-49 / Block.tsx:55: a group at the unit pose holding one box per rack mesh. */
function rackGroup(scene: SceneData): THREE.Group {
  const unit = scene.cabinets[0];
  if (unit.kind !== "equipmentRack") throw new Error(`expected equipmentRack, got ${unit.kind}`);
  const group = new THREE.Group();
  group.position.set(unit.position.x, unit.position.y, unit.position.z);
  group.rotation.set(0, unit.rotation, 0);
  for (const m of equipmentRackMeshes(unit.elevation, { compliant: unit.isCompliant })) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...m.size));
    mesh.position.set(...m.position);
    group.add(mesh);
  }
  group.updateMatrixWorld(true);
  return group;
}

async function legB(): Promise<Check[]> {
  if (scenes.length !== PROFILES.length) return [["RA-609a scenes", false, `skipped: ${scenes.length}/${PROFILES.length} scenes`]];
  const checks: Check[] = [];
  for (const [profileId, scene] of scenes) {
    const bounds = sceneBoundsFor(scene);
    const focus = bounds.focus;
    if (!focus) return [[`${profileId}: sceneBoundsFor has a focus`, false]];
    const tail = presetsFor(bounds).slice(-2);
    const { camera, target } = await settledRack3d(scene);
    const pose = rack3dPose(focus, FOV_DEG, VIEW.width / VIEW.height);
    const drift = camera.position.distanceTo(new THREE.Vector3(...pose.position));
    const [azimuth, elevation] = cameraAngles(camera, focus);
    const targetErr = target.distanceTo(new THREE.Vector3(...focus.center));
    const box = new THREE.Box3().setFromObject(rackGroup(scene));
    let [top, bottom, inside] = [Infinity, -Infinity, true];
    for (let i = 0; i < 8; i++) {
      const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(camera);
      inside &&= p.z > -1 && p.z < 1 && Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1;
      const cssY = ((1 - p.y) / 2) * VIEW.height;
      [top, bottom] = [Math.min(top, cssY), Math.max(bottom, cssY)];
    }
    const fraction = (bottom - top) / VIEW.height;
    const azDeg = THREE.MathUtils.radToDeg(RACK_3D_AZIMUTH_RAD);
    const elDeg = THREE.MathUtils.radToDeg(RACK_3D_ELEVATION_RAD);
    checks.push(
      [`${profileId}: presetsFor ends [Front elevation, Rack 3D]`, tail[0] === FRONT_ELEVATION_PRESET && tail[1] === RACK_3D_PRESET,
        tail.map((p) => p.name).join(", ")],
      [`${profileId}: position within ${POS_TOL_M} m of rack3dPose after ${EXTRA_FRAMES} frames past rest`, drift <= POS_TOL_M,
        `drift ${drift.toExponential(2)} m, distance ${camera.position.distanceTo(target).toFixed(4)} m`],
      [`${profileId}: azimuth ${azDeg}° ± ${ANGLE_TOL_DEG}° toward rack-local −X`, Math.abs(azimuth - azDeg) <= ANGLE_TOL_DEG, `${azimuth.toFixed(3)}°`],
      [`${profileId}: elevation ${elDeg}° ± ${ANGLE_TOL_DEG}°`, Math.abs(elevation - elDeg) <= ANGLE_TOL_DEG, `${elevation.toFixed(3)}°`],
      [`${profileId}: target = focus centre`, targetErr <= POS_TOL_M, `error ${targetErr.toExponential(2)} m`],
      [`${profileId}: all 8 rack AABB corners inside the frustum`, inside],
      [`${profileId}: rack height ≥ ${MIN_RACK_HEIGHT_FRACTION * 100} % of the ${VIEW.height} px frame`, fraction >= MIN_RACK_HEIGHT_FRACTION,
        `${(fraction * 100).toFixed(1)} % (top ${top.toFixed(0)} px, bottom ${bottom.toFixed(0)} px)`],
    );
  }
  return checks;
}

async function legC(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/design-studio`, undefined, { label: "ebatt-609 GET /design-studio" });
  const type = r.headers.get("content-type") ?? "";
  return [["status 200", r.status === 200, `got ${r.status}`], ["content-type text/html", type.includes("text/html"), type]];
}

async function main(): Promise<void> {
  console.log(`EBATT-609 §8.A Rack 3D probe against ${BASE_URL} (real camera-controls + three for RA-609b)`);
  await leg("RA-609a", "a manual equipment commit on the live routes selects perspective, then Rack 3D", legA);
  await leg("RA-609b", "Rack 3D holds its box-fit pose through camera-controls; the rack fills ≥ 60 % of the frame height", legB);
  await leg("RA-609c", "anonymous GET /design-studio returns 200 text/html", legC);
  if (process.env.RACK3D_BROWSER === "1") {
    const result = await rack3dBrowserLeg(BASE_URL).catch((e: unknown): { checks: Check[] } =>
      ({ checks: [["browser leg ran", false, e instanceof Error ? e.message.split("\n")[0] : String(e)]] }));
    if ("skip" in result) console.log(`SKIP  RA-609B1  ${result.skip}`);
    else await leg("RA-609B1", "browser: Generate selects Rack 3D and the rack fills ≥ 60 % of the canvas height", async () => result.checks);
  } else {
    console.log("SKIP  RA-609B1  set RACK3D_BROWSER=1");
  }
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
  console.log("all EBATT-609 legs passed");
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-609 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});

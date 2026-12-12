/**
 * EBATT-600 §8.A Runtime Acceptance (#1436): orthographic presets keep their fit zoom through
 * camera-controls. RA-600a/b drive applyPreset (src/lib/3d/apply-preset.ts) against the REAL
 * camera-controls 3.1.2 and a REAL three OrthographicCamera under tsx: no vitest, no mocks. The
 * unit tests fake camera-controls, which is exactly why #1436 shipped green.
 *
 * Legs (browser-free; GET-only; no D1 writes, no metered calls):
 *   RA-600a  harness control: a direct camera.zoom write is reverted by controls.update() (the
 *            #1436 mechanism, reproduced with the real library). Then Front elevation on the
 *            capture-leg equipment scene settles at orthoFitZoom (±0.5 %), maxZoom ≥ zoom, the
 *            rack fills ≥ 80 % of the 800 px frame height (≈ 90.9 %) and is centred.
 *   RA-600b  front / side / plan on the 8 × 6 × 3 m golden room settle at 123.077 / 164.103 /
 *            102.564 (±0.5 %); in front the room spans ≥ 75 % of the 1280 px width (≈ 76.9 %).
 *   RA-600c  GET /design-studio → 200 text/html: the page bundle importing the changed
 *            SceneController still serves on the Worker.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-600-ortho-preset-zoom
 *
 * Exit 0 = every leg passed; exit 1 = at least one leg failed (detail printed).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as THREE from "three";
import CameraControls from "camera-controls";

import { probeFetch } from "./lib/probe-fetch";
import { applyPreset, orthoFitZoom } from "../src/lib/3d/apply-preset";
import {
  FRONT_ELEVATION_PRESET, getPresetByName, sceneBoundsFor, type CameraPreset, type SceneBounds,
} from "../src/lib/3d/camera-presets";
import { bridgeEquipmentElevationToScene } from "../src/lib/3d/equipment-scene-bridge";
import type { SceneData } from "../src/lib/3d/scene-types";
import { EQUIPMENT_RACK_PROFILES } from "../src/lib/calculations/shared/equipment-rack-profiles";
import type { RackElevation } from "../src/lib/calculations/shared/ru-slotting-types";
import type { PowerComponentInput } from "../src/lib/components/types";

export {};

/** Node has no DOMRect. camera-controls 3.1.2 builds two as class fields in its constructor
 *  (`_elementRect`, `_interactiveArea`; published module L577-582) and reads them only once a DOM
 *  element is connected, which this probe never does. The only DOM global the rig needs. */
class DOMRectStub {
  constructor(public x = 0, public y = 0, public width = 0, public height = 0) {}
}
const domGlobals = globalThis as { DOMRect?: unknown };
domGlobals.DOMRect ??= DOMRectStub;

CameraControls.install({ THREE });

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const VIEW = { width: 1280, height: 800 }; // ADR-035 capture frame
const FRAME_S = 1 / 60;
const MAX_FRAMES = 1200;
/** BatterySceneCanvas ORTHO_DEFAULTS zoom: what #1436 left every ortho view at. */
const CANVAS_ZOOM = 100;
/** Stage ORTHO_MAX_ZOOM: the room ceiling a stale prop can still hold when Front elevation applies. */
const STALE_MAX_ZOOM = 500;
const ZOOM_TOL = 0.005;
const MIN_RACK_FRACTION = 0.8;
const MIN_ROOM_WIDTH_FRACTION = 0.75;
const CENTRE_TOL_NDC = 0.05;
const ROOM: SceneBounds = { length: 8, width: 6, height: 3 };
/** Hand-derived fit zooms on ROOM: min(1280 / (w × 1.3), 800 / (h × 1.3)). */
const ROOM_ZOOMS: ReadonlyArray<[name: string, zoom: number]> = [["front", 123.077], ["side", 164.103], ["plan", 102.564]];
const ROWS = resolve(process.cwd(), "src", "__tests__", "calculations", "fixtures", "ru-slotting", "components.json");

type Check = [label: string, ok: boolean, detail?: string];
type Rig = { camera: THREE.OrthographicCamera; controls: CameraControls };

let failures = 0;

/** One `PASS  RA-600x — …` / `FAIL  RA-600x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  let checks: Check[];
  try {
    checks = await run();
  } catch (e: unknown) {
    checks = [["leg ran", false, e instanceof Error ? e.message : String(e)]];
  }
  const passed = checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

/** The Canvas camera and the Controls.tsx limits, with no DOM element (camera-controls connects none). */
function rig(): Rig {
  const camera = new THREE.OrthographicCamera(-VIEW.width / 2, VIEW.width / 2, VIEW.height / 2, -VIEW.height / 2, 0.1, 1000);
  camera.position.set(3, 3, 3);
  camera.zoom = CANVAS_ZOOM;
  camera.updateProjectionMatrix();
  const controls = new CameraControls(camera);
  controls.minDistance = 0.4;
  controls.maxDistance = 15;
  controls.minPolarAngle = 0;
  controls.maxPolarAngle = Math.PI / 2;
  controls.minZoom = 0.4;
  controls.maxZoom = STALE_MAX_ZOOM;
  return { camera, controls };
}

/** Applies the preset without awaiting, then pumps frames until camera-controls rests. */
async function settle(preset: CameraPreset, bounds: SceneBounds): Promise<Rig> {
  const { camera, controls } = rig();
  let done = false;
  const applied = applyPreset(preset, bounds, controls, () => undefined, camera).then(() => { done = true; });
  for (let i = 0; i < MAX_FRAMES && !done; i++) {
    controls.update(FRAME_S);
    await new Promise((r) => setImmediate(r));
  }
  if (!done) throw new Error(`${preset.name}: camera-controls did not rest within ${MAX_FRAMES} frames`);
  await applied;
  camera.updateMatrixWorld();
  return { camera, controls };
}

function ndc(camera: THREE.Camera, x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, y, z).project(camera);
}

function zoomCheck(label: string, actual: number, expected: number): Check {
  const err = Math.abs(actual - expected) / expected;
  return [`${label} camera.zoom within ${ZOOM_TOL * 100} % of ${expected.toFixed(3)}`, err <= ZOOM_TOL, `got ${actual.toFixed(3)}`];
}

/** The capture-leg composition (tests/snapshots/dsc-golden-capture.spec.ts equipmentScene()):
 *  1U distribution at RU 12, a 6-position shelf at RU 11 with 5 fitted, on wall-12u-600. */
function equipmentScene(): SceneData {
  const rows = JSON.parse(readFileSync(ROWS, "utf8")) as PowerComponentInput[];
  const profile = EQUIPMENT_RACK_PROFILES.find((p) => p.id === "wall-12u-600");
  if (!profile) throw new Error("wall-12u-600 profile missing");
  const elevation: RackElevation = {
    id: "elevation-1", profileId: profile.id, templateId: "compact-wall",
    slots: [
      { startRu: 12, ruHeight: 1, componentId: "test-dist-gaps-1u", componentType: "dc_distribution", label: "test-dist-gaps-1u", quantity: 1 },
      { startRu: 11, ruHeight: 1, componentId: "test-shelf-agnostic-1u-6pos", componentType: "subrack", label: "test-shelf-agnostic-1u-6pos", quantity: 1, modulesFitted: 5 },
    ],
    usedRu: 2, freeRu: 10, totalWeightKg: 0, totalHeatW: 0, moduleCount: 5, subrackCount: 1, rectifierKwInstalled: 9,
    scores: { heavyLow: 0.5, meterErgonomics: 0.9, contiguity: 1, headroom: 0.6, heatMargin: 0.4, composite: 0.7 },
    reviewStatus: "unreviewed", dataGaps: [],
  };
  return bridgeEquipmentElevationToScene({
    id: "layout-eq-1", arrangement: "LINEAR",
    positions: [{ x: 1, y: 1, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 }],
    rackCount: 1, requestedCount: 1, batteriesPerRow: 1,
    scores: { spaceUtilization: 0.1, accessibility: 1, compliance: 1, composite: 0.64 },
    effectiveRackWidth: 0.6, effectiveRackDepth: 0.45, violations: [], isValid: true,
  }, { length: 8, width: 6, height: 3 }, elevation, profile, rows,
  { aspectRatio: 1.33, totalArea: 48, usableArea: 40, recommendedArrangement: "LINEAR", maxBatteryCount: 20 });
}

async function legA(): Promise<Check[]> {
  const control = rig();
  control.camera.zoom = 1000;
  control.camera.updateProjectionMatrix();
  control.controls.update(FRAME_S);
  const checks: Check[] = [[`harness control: a direct camera.zoom = 1000 write is reverted to ${CANVAS_ZOOM} by update()`,
    control.camera.zoom === CANVAS_ZOOM, `got ${control.camera.zoom}`]];

  const bounds = sceneBoundsFor(equipmentScene());
  const focus = bounds.focus;
  if (!focus) return [...checks, ["equipment scene has a Front elevation focus", false, "sceneBoundsFor returned no focus"]];
  const { camera, controls } = await settle(FRONT_ELEVATION_PRESET, bounds);
  const fit = orthoFitZoom(FRONT_ELEVATION_PRESET, bounds, camera);
  const [cx, cy, cz] = focus.center;
  const top = ndc(camera, cx, cy + focus.heightM / 2, cz);
  const bottom = ndc(camera, cx, cy - focus.heightM / 2, cz);
  const fraction = (top.y - bottom.y) / 2;
  const centre = ndc(camera, cx, cy, cz);
  return [
    ...checks,
    zoomCheck("Front elevation", camera.zoom, fit),
    [`controls.maxZoom ≥ camera.zoom`, controls.maxZoom >= camera.zoom, `maxZoom ${controls.maxZoom.toFixed(3)}`],
    [`rack height ≥ ${MIN_RACK_FRACTION * 100} % of the ${VIEW.height} px frame`, fraction >= MIN_RACK_FRACTION,
      `${(fraction * 100).toFixed(1)} % = ${(fraction * VIEW.height).toFixed(0)} px; heightM ${focus.heightM}`],
    [`rack centred (|ndc| < ${CENTRE_TOL_NDC})`, Math.abs(centre.x) < CENTRE_TOL_NDC && Math.abs(centre.y) < CENTRE_TOL_NDC,
      `ndc (${centre.x.toFixed(4)}, ${centre.y.toFixed(4)})`],
  ];
}

async function legB(): Promise<Check[]> {
  const checks: Check[] = [];
  for (const [name, expected] of ROOM_ZOOMS) {
    const preset = getPresetByName(name);
    if (!preset) {
      checks.push([`preset ${name} exists`, false]);
      continue;
    }
    const { camera } = await settle(preset, ROOM);
    checks.push(zoomCheck(name, camera.zoom, expected));
    if (name === "front") {
      const width = (ndc(camera, ROOM.length / 2, ROOM.height / 2, 0).x - ndc(camera, -ROOM.length / 2, ROOM.height / 2, 0).x) / 2;
      checks.push([`front: room width ≥ ${MIN_ROOM_WIDTH_FRACTION * 100} % of the ${VIEW.width} px frame`, width >= MIN_ROOM_WIDTH_FRACTION,
        `${(width * 100).toFixed(1)} % = ${(width * VIEW.width).toFixed(0)} px`]);
    }
  }
  return checks;
}

async function legC(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/design-studio`, undefined, { label: "ebatt-600 GET /design-studio" });
  const type = r.headers.get("content-type") ?? "";
  return [["status 200", r.status === 200, `got ${r.status}`], ["content-type text/html", type.includes("text/html"), type]];
}

async function main(): Promise<void> {
  console.log(`EBATT-600 §8.A ortho preset zoom probe (real camera-controls; RA-600c against ${BASE_URL})`);
  await leg("RA-600a", "Front elevation keeps its fit zoom through camera-controls (rack ≥ 80 % of frame height)", legA);
  await leg("RA-600b", "the front, side and plan room presets settle at their fit zoom", legB);
  await leg("RA-600c", "anonymous GET /design-studio returns 200 text/html", legC);
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-600 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});

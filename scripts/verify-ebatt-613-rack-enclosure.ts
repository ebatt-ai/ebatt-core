/**
 * EBATT-613 §8.A Runtime Acceptance: the equipment cabinet carries its enclosure panels on scenes
 * the live routes produce. Runs the client's own runEquipmentGeneratePath against a REAL Workers
 * preview (opennextjs-cloudflare preview + the local D1 migrated by e2e-runtime-acceptance.yml),
 * then runs the shipped equipmentRackMeshes and a REAL three Box3 over each committed unit under
 * tsx: no vitest, no mocks.
 *
 * Legs (browser-free; every metered POST is anonymous: no Origin, no Cookie, no retry):
 *   RA-613a  GET /api/v1/components?review_status=all → 200 with rows; then, for wall-12u-600
 *            and floor-42u-800, runEquipmentGeneratePath(ctx, "manual", …) through a fetch shim:
 *            both POSTs 2xx, no error, one scene with one equipmentRack unit of the profile, and
 *            the ADR-035 invariants hold.
 *   RA-613b  per RA-613a unit: panel keys directly after rail-1 (side, side, bottom on the wall
 *            unit / rear on the floor unit); translucent frame-grey, depth-write-free, renderOrder
 *            panels and no other mesh carrying either field; every panel inside w × h × d; no
 *            front panel; no XZ overlap between a side/rear panel and a post; the rack group Box3
 *            with and without the panels equal (1e-9); non-compliant colours only the posts.
 *   RA-613c  anonymous GET /design-studio → 200 text/html.
 *
 * Writes: four anon_calc_quota rows per run (two `equipmentrack`, two `spatial`). Nothing else.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-613-rack-enclosure
 * Exit 0 = every leg passed; exit 1 = at least one leg failed.
 */
import * as THREE from "three";

import { probeFetch, resolveTimeoutMs, withConnectionClose } from "./lib/probe-fetch";
import { DEFAULT_CLEARANCES } from "../src/lib/3d/cabinet-templates";
import {
  ENCLOSURE_PANEL_OPACITY, ENCLOSURE_PANEL_RENDER_ORDER, EQUIPMENT_FRAME_COLOR, EQUIPMENT_NON_COMPLIANT_COLOR,
  EQUIPMENT_SCENE, equipmentRackMeshes, type EquipmentMesh,
} from "../src/lib/3d/equipment-rack-geometry";
import { checkSceneInvariants } from "../src/lib/3d/scene-invariants";
import type { SceneData } from "../src/lib/3d/scene-types";
import type { PowerComponentInput } from "../src/lib/components/types";
import type { FormState } from "../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import { INITIAL_EQUIPMENT_FORM } from "../src/app/room-layout-3d/equipment-mode";
import { runEquipmentGeneratePath, type EquipmentGenerateContext } from "../src/app/room-layout-3d/generate-paths/equipment-generate";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const TOL = 1e-9;
const PROFILES = ["wall-12u-600", "floor-42u-800"] as const;
const PANEL_KEYS: Record<(typeof PROFILES)[number], string[]> = {
  "wall-12u-600": ["panel-side--1", "panel-side-1", "panel-bottom"],
  "floor-42u-800": ["panel-side--1", "panel-side-1", "panel-rear"],
};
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
type EquipmentUnit = Extract<SceneData["cabinets"][number], { kind: "equipmentRack" }>;

let failures = 0;
const units: [profileId: (typeof PROFILES)[number], unit: EquipmentUnit][] = [];

/** One `PASS  RA-613x — …` / `FAIL  RA-613x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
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
  const r = await probeFetch(`${BASE_URL}/api/v1/components?review_status=all`, undefined, { label: "ebatt-613 GET components" });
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
    const cabinets = scene?.cabinets ?? [];
    const unit = cabinets.length === 1 && cabinets[0].kind === "equipmentRack" ? cabinets[0] : null;
    const issues = scene ? checkSceneInvariants(scene, { count: 1 }) : ["no scene"];
    if (unit?.elevation.profileId === profileId) units.push([profileId, unit]);
    checks.push(
      [`${profileId}: both POSTs 2xx`, calls.length === 2 && calls.every(([, s]) => s >= 200 && s < 300), JSON.stringify(calls)],
      [`${profileId}: no setError message`, errors.length === 0, JSON.stringify(errors.map(([, a]) => a))],
      [`${profileId}: one scene, one equipmentRack unit of the profile`, unit?.elevation.profileId === profileId,
        `scenes ${committed.length}, kinds ${JSON.stringify(cabinets.map((c) => c.kind))}`],
      [`${profileId}: checkSceneInvariants = []`, issues.length === 0, JSON.stringify(issues)],
    );
  }
  return checks;
}

/** EquipmentRack.tsx's group / Block.tsx's box: a group at the unit pose holding one box per kept rack mesh. */
function rackGroup(unit: EquipmentUnit, keep: (m: EquipmentMesh) => boolean): THREE.Group {
  const group = new THREE.Group();
  group.position.set(unit.position.x, unit.position.y, unit.position.z);
  group.rotation.set(0, unit.rotation, 0);
  for (const m of equipmentRackMeshes(unit.elevation, { compliant: unit.isCompliant }).filter(keep)) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...m.size));
    mesh.position.set(...m.position);
    group.add(mesh);
  }
  group.updateMatrixWorld(true);
  return group;
}

const isPanel = (m: EquipmentMesh): boolean => m.key.startsWith("panel-");
const lo = (m: EquipmentMesh, i: number): number => m.position[i] - m.size[i] / 2;
const hi = (m: EquipmentMesh, i: number): number => m.position[i] + m.size[i] / 2;
const fmtBox = (b: THREE.Box3): string =>
  `[${b.min.toArray().map((v) => v.toFixed(6)).join(", ")}]–[${b.max.toArray().map((v) => v.toFixed(6)).join(", ")}]`;

/** RA-613b checks (1)–(7) on one live unit. */
function enclosureChecks(profileId: (typeof PROFILES)[number], unit: EquipmentUnit): Check[] {
  const el = unit.elevation;
  const { widthM: w, depthM: d, heightM: h } = el;
  const list = equipmentRackMeshes(el, { compliant: unit.isCompliant });
  const keys = list.map((m) => m.key);
  const panels = list.filter(isPanel);
  const rail = keys.indexOf("rail-1");
  const env: [number, number][] = [[-w / 2, w / 2], [0, h], [-d / 2, d / 2]];
  const outside = panels.filter((p) => env.some(([a, b], i) => lo(p, i) < a - TOL || hi(p, i) > b + TOL)).map((p) => p.key);
  const front = panels.filter((p) => (p.size[2] === Math.min(...p.size) && p.position[2] > 0) || hi(p, 2) > d / 2 + TOL);
  const posts = list.filter((m) => m.key.startsWith("post-"));
  const clash = panels.filter((p) => p.key !== "panel-bottom").flatMap((p) => posts
    .filter((q) => Math.min(hi(p, 0), hi(q, 0)) - Math.max(lo(p, 0), lo(q, 0)) > TOL
      && Math.min(hi(p, 2), hi(q, 2)) - Math.max(lo(p, 2), lo(q, 2)) > TOL)
    .map((q) => `${p.key}/${q.key}`));
  const material = panels.every((p) => p.family === "equipmentFrame" && p.color === EQUIPMENT_FRAME_COLOR
    && p.opacity === ENCLOSURE_PANEL_OPACITY && p.depthWrite === false && p.renderOrder === ENCLOSURE_PANEL_RENDER_ORDER);
  const stray = list.filter((m) => !isPanel(m) && ("depthWrite" in m || "renderOrder" in m)).map((m) => m.key);
  const withBox = new THREE.Box3().setFromObject(rackGroup(unit, () => true));
  const withoutBox = new THREE.Box3().setFromObject(rackGroup(unit, (m) => !isPanel(m)));
  const boxDelta = Math.max(withBox.min.distanceTo(withoutBox.min), withBox.max.distanceTo(withoutBox.max));
  const red = equipmentRackMeshes(el, { compliant: false });
  const redOk = red.filter((m) => m.key.startsWith("post-")).every((m) => m.color === EQUIPMENT_NON_COMPLIANT_COLOR)
    && red.filter(isPanel).length === 3 && red.filter(isPanel).every((m) => m.color === EQUIPMENT_FRAME_COLOR);
  return [
    [`${profileId}: (1) panel keys ${JSON.stringify(PANEL_KEYS[profileId])} directly after rail-1`,
      rail >= 0 && JSON.stringify(keys.slice(rail + 1, rail + 4)) === JSON.stringify(PANEL_KEYS[profileId]) && panels.length === 3,
      JSON.stringify(panels.map((p) => p.key))],
    [`${profileId}: (2) panels frame grey, opacity ${ENCLOSURE_PANEL_OPACITY} < 1, depthWrite false, renderOrder ${ENCLOSURE_PANEL_RENDER_ORDER}; no other mesh carries either`,
      material && ENCLOSURE_PANEL_OPACITY < 1 && stray.length === 0, stray.length ? `stray ${JSON.stringify(stray)}` : undefined],
    [`${profileId}: (3) every panel inside [−w/2, w/2] × [0, h] × [−d/2, d/2]`, outside.length === 0,
      `w ${w}, h ${h}, d ${d}${outside.length ? `, outside ${JSON.stringify(outside)}` : ""}`],
    [`${profileId}: (4) no front panel; every panel z-max ≤ d/2`, front.length === 0, front.map((p) => p.key).join(", ") || undefined],
    [`${profileId}: (5) no side/rear panel overlaps a post in XZ`, clash.length === 0, clash.join(", ") || undefined],
    [`${profileId}: (6) rack Box3 with panels = without panels (${TOL})`, boxDelta <= TOL,
      `with ${fmtBox(withBox)}, without ${fmtBox(withoutBox)}`],
    [`${profileId}: (7) compliant:false → four posts ${EQUIPMENT_NON_COMPLIANT_COLOR}, panels ${EQUIPMENT_FRAME_COLOR}`, redOk],
  ];
}

async function legB(): Promise<Check[]> {
  if (units.length !== PROFILES.length) return [["RA-613a units", false, `skipped: ${units.length}/${PROFILES.length} units`]];
  return [
    ["panel thickness is EQUIPMENT_SCENE.PANEL_THICKNESS_M", EQUIPMENT_SCENE.PANEL_THICKNESS_M > 0, `${EQUIPMENT_SCENE.PANEL_THICKNESS_M} m`],
    ...units.flatMap(([profileId, unit]) => enclosureChecks(profileId, unit)),
  ];
}

async function legC(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/design-studio`, undefined, { label: "ebatt-613 GET /design-studio" });
  const type = r.headers.get("content-type") ?? "";
  return [["status 200", r.status === 200, `got ${r.status}`], ["content-type text/html", type.includes("text/html"), type]];
}

async function main(): Promise<void> {
  console.log(`EBATT-613 §8.A rack enclosure probe against ${BASE_URL}`);
  await leg("RA-613a", "a manual equipment commit on the live routes yields one equipmentRack unit per profile", legA);
  await leg("RA-613b", "each live cabinet carries the enclosure panels inside its unchanged envelope", legB);
  await leg("RA-613c", "anonymous GET /design-studio returns 200 text/html", legC);
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
  console.log("all EBATT-613 legs passed");
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-613 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});

/**
 * EBATT-632 (ENCLCLEARUI) §8.A RA-632e / RA-632f, split out of verify-ebatt-632-enclclearui.ts to keep it under 300
 * lines (plan FB4-2, applied a third time; the ebatt-624/626 scripts/lib precedent). Part of the probe's one §8.A
 * artefact. Also home of the placement helpers the probe and these legs share (placementsOf, rearsOf).
 *
 * The cabinet-mode body is built exactly as useLayoutGeneration.ts builds it for Custom 600 × 600 × 1200 with the
 * charger on: computeLayout(CUSTOM_600, BLOCK, N) → racks = cabinetsRequired; buildOptimizeBody with the cabinet
 * footprint, the BATTERY height (as the hook sends it), chargerInclusiveCount(racks, true) units and no unitWeightKg
 * (an unknown weight). The bridge is the hook's: applyChargerRole(bridgeCandidateToScene(…, N, …, CUSTOM_600,
 * DEFAULT_CLEARANCES), true); withChargerEnvelope is the identity with no accepted DC system, and a probe has none.
 *   RA-632e  declared (enclosed: true): batteryUnits { kind: "enclosed" }, 200, live = engineOf, every unit flagged
 *            (CHG-1 included), rears at 0.1 + r·(d + ws), front ≥ ws, row 0 abutting, T1 = violations; dragging rack-3
 *            into rack-1's front band reports "front working space" on rack-1 and no maintenance_access; {} ⇒ same scene.
 *   RA-632f  undeclared (enclosed: false): no batteryUnits, 200, live = engineOf, nothing placedEnclosed or flagged;
 *            the same drag (front depth 0.914 m from this scene's rack-1) gives ≥ 1 maintenance_access (open-rack rule).
 * Writes: 2 anonymous `spatial` uses (one fresh anon id each, through the probe's post()).
 */
import { isDeepStrictEqual } from "node:util";
import { BLOCK, CUSTOM_600, VOLTS, type Check } from "./ebatt-624-enclui-persist-legs";
import { engineOf, type Live } from "./ebatt-632-enclclearui-pins-leg";
import { applyChargerRole, buildOptimizeBody, chargerInclusiveCount } from "../../src/app/room-layout-3d/sector-wiring";
import { computeLayout } from "../../src/lib/3d/layout-calculator";
import { DEFAULT_CLEARANCES } from "../../src/lib/3d/cabinet-templates";
import { bridgeCandidateToScene, placedEnclosed } from "../../src/lib/3d/spatial-bridge";
import { applyOverridesToScene, enclosedUnitsOf, sceneToValidationInput, wallUnitOf } from "../../src/lib/3d/placement-overrides";
import { isTurned } from "../../src/lib/spatial/wall-mount-layout";
import { frontClearDepthM, validateWithEnclosedUnits } from "../../src/lib/spatial/enclosed-rules";
import { wallUnitWorkingSpaceM, type WallUnitFront } from "../../src/lib/spatial/wall-mount-rules";
import type { BatteryPlacement } from "../../src/lib/spatial/schemas";
import type { LayoutCandidate } from "../../src/lib/spatial/types";
import type { SceneData } from "../../src/lib/3d/scene-types";

const TOL_M = 0.001;
const REAR_GAP_M = 0.1; // ENCLOSED_REAR_GAP_M
const R8 = { length: 8, width: 6, height: 3 };
const WS = wallUnitWorkingSpaceM(VOLTS);
/** IEEE 484 working space (m): the open-rack drag's front depth (plan Phase 5.3, RA-632f). */
const IEEE_484_WS_M = 0.914;
const CAB_M = { width: CUSTOM_600.width / 1000, depth: CUSTOM_600.depth / 1000 };
const BLOCK_MM = { width: BLOCK.widthMm, height: BLOCK.heightMm, depth: BLOCK.depthMm };
/** 24 blocks → 6 per Custom 600 cabinet → 4 cabinets, + CHG-1 = 5 units: rack-3 exists to drag (racks ≥ 3). */
const N = 24;
const j = JSON.stringify;

/** The candidate's placements in the optimizer's corner frame: rack-1 at the effective size, units 1.. at the
 *  enclosure footprint when there is one (verify-ebatt-629-enclclear.ts placementsOf, module-private there). */
export function placementsOf(c: LayoutCandidate): BatteryPlacement[] {
  return c.positions.map((p, i) => {
    const f = i > 0 && c.enclosureFootprint ? c.enclosureFootprint : { width: c.effectiveRackWidth, depth: c.effectiveRackDepth };
    return { x: p.x, y: p.y, width: f.width, depth: f.depth, height: 1, label: p.rackId };
  });
}

export interface Rear { label: string; row: number; ok: boolean }

/** Each placement's rear (y facing north, x facing east) as a back-to-back row index r: rear = 0.1 + r·(d + ws). */
export function rearsOf(pl: readonly BatteryPlacement[], front: WallUnitFront, ws: number): Rear[] {
  return pl.map((q) => {
    const [v, d] = front === "north" ? [q.y, q.depth] : [q.x, q.width];
    const row = Math.round((v - REAR_GAP_M) / (d + ws));
    return { label: `${q.label}@${v}`, row, ok: row >= 0 && Math.abs(v - (REAR_GAP_M + row * (d + ws))) <= TOL_M };
  });
}

/** The rears check over k units, one of them on row 0. */
export const rearsCheck = (rears: Rear[], k: number, ws: number): Check => [`rears at 0.1 + r·(d + ${ws}) ± 1 mm, r ≥ 0 integer, one at r = 0`,
  rears.length === k && rears.every((x) => x.ok) && rears.some((x) => x.row === 0),
  rears.map((x) => `${x.label} r${x.row}${x.ok ? "" : " OFF"}`).join(" ")];

/** The hook's cabinet-mode body for N blocks in Custom 600 cabinets, charger on. */
function cabinetBody(enclosed: boolean): { body: ReturnType<typeof buildOptimizeBody>; racks: number } {
  const racks = computeLayout({ cabinet: CUSTOM_600, battery: BLOCK_MM, totalBatteryCount: N, clearances: DEFAULT_CLEARANCES }).cabinetsRequired;
  const body = buildOptimizeBody({ room: R8, batteryWidth: CAB_M.width, batteryDepth: CAB_M.depth, batteryHeight: BLOCK.heightMm / 1000,
    batteryCount: chargerInclusiveCount(racks, true), systemVoltage: VOLTS, sectorPreset: "balanced", enclosed });
  return { body, racks };
}

interface Placed { checks: Check[]; best: LayoutCandidate | null; scene: SceneData | null; candidates: LayoutCandidate[] }

/** One live POST of the body: 200, racks ≥ 3, live = in-process engine; the best candidate bridged as the hook does. */
async function place(post: (body: unknown) => Promise<Live>, enclosed: boolean): Promise<Placed> {
  const { body, racks } = cabinetBody(enclosed);
  const live = await post(body);
  const best = live.result?.bestCandidate ?? live.result?.candidates[0] ?? null;
  const scene = best && live.result ? applyChargerRole(bridgeCandidateToScene(best, R8, BLOCK_MM, N, live.result.roomAnalysis,
    CUSTOM_600, DEFAULT_CLEARANCES), true) : null;
  const checks: Check[] = [
    [`racks = cabinetsRequired(${N} blocks) ≥ 3 (rack-3 exists to drag); batteryCount = racks + CHG-1`,
      racks >= 3 && body.batteryCount === racks + 1, `racks ${racks}, batteryCount ${body.batteryCount}`],
    enclosed ? ["the body's batteryUnits deep-equals { kind: \"enclosed\" }", isDeepStrictEqual(body.batteryUnits, { kind: "enclosed" }), j(body.batteryUnits)]
      : ["the body has no batteryUnits key", !("batteryUnits" in body), ""],
    ["live 200 equals the in-process engine (the route's dispatch)", live.status === 200 && live.result !== null
      && j(live.result) === j(engineOf(body)), live.detail.slice(0, 80)],
    ["a best candidate bridged to a scene with CHG-1 at index 0", scene !== null && scene.cabinets[0]?.kind === "chargerCabinet"
      && scene.cabinets.length === body.batteryCount, `${scene?.cabinets.length ?? 0} units`],
  ];
  return { checks, best, scene, candidates: live.result?.candidates ?? [] };
}

/** The centre (override frame = optimizer corner frame) of rack-1's front band at `depth / 2` out from its front. */
function frontTarget(p0: BatteryPlacement, front: WallUnitFront, depth: number): { x: number; y: number } {
  return front === "north" ? { x: p0.x + p0.width / 2, y: p0.y + p0.depth + depth / 2 }
    : { x: p0.x + p0.width + depth / 2, y: p0.y + p0.depth / 2 };
}

/** RA-632e: `post` is the probe's anonymous spatial POST. */
export async function cabinetLegE(post: (body: unknown) => Promise<Live>): Promise<Check[]> {
  const { checks, best, scene } = await place(post, true);
  if (!best || !scene || scene.cabinets.length < 3) return checks;
  const front: WallUnitFront = isTurned(best, CAB_M.width) ? "east" : "north";
  const pl = placementsOf(best);
  const rears = rearsOf(pl, front, WS);
  const along = (q: BatteryPlacement): [number, number] => (front === "north" ? [q.x, q.width] : [q.y, q.depth]);
  const row0 = pl.filter((_, i) => rears[i].row === 0).map(along).sort((a, b) => a[0] - b[0]);
  const gaps = row0.slice(1).map(([a], i) => [a - row0[i][0], row0[i][1]]);
  const shallow = pl.map((_, i) => i).filter((i) => frontClearDepthM(R8, pl, i, front) < WS - TOL_M);
  const t1 = validateWithEnclosedUnits(sceneToValidationInput(scene, VOLTS), wallUnitOf(scene), enclosedUnitsOf(scene));
  const dragged = applyOverridesToScene(scene, { [scene.cabinets[2].rackId]: frontTarget(pl[0], front, WS) }, VOLTS);
  const ws0 = dragged.cabinets[0].violations.filter((v) => v.type === "working_space");
  const maint = dragged.cabinets.flatMap((c) => (c.enclosed ? c.violations : [])).filter((v) => v.type === "maintenance_access");
  return [...checks,
    ["best candidate placedEnclosed; every unit enclosed, CHG-1 included", placedEnclosed(best)
      && scene.cabinets.every((c) => c.enclosed === true), j(scene.cabinets.map((c) => [c.kind, c.enclosed]))],
    rearsCheck(rears, pl.length, WS),
    [`front working space ≥ ${WS} m on every unit (faces ${front}; best isValid ${best.isValid})`, best.isValid && shallow.length === 0, j(shallow)],
    ["row 0 abutting: ≥ 2 units, each along-wall step = the unit's width ± 1 mm", row0.length >= 2
      && gaps.every(([g, w]) => Math.abs(g - w) <= TOL_M), j(gaps)],
    ["T1: validateWithEnclosedUnits(scene) deep-equals best.violations", isDeepStrictEqual(t1, best.violations),
      `${t1.length} vs ${best.violations.length}`],
    ["drag rack-3 into rack-1's front: rack-1 gets working_space naming the front working space",
      ws0.some((v) => v.suggestion.includes("front working space")), j(ws0.map((v) => v.suggestion))],
    ["drag: no flagged unit has maintenance_access", maint.length === 0, j(maint.map((v) => v.placementLabel))],
    ["T2: no override returns the scene by reference", applyOverridesToScene(scene, {}, VOLTS) === scene],
  ];
}

/** RA-632f: the undeclared (old, open-rack) cabinet body keeps the open-rack rule and the open-rack drag. */
export async function cabinetLegF(post: (body: unknown) => Promise<Live>): Promise<Check[]> {
  const { checks, best, scene, candidates } = await place(post, false);
  if (!best || !scene || scene.cabinets.length < 3) return checks;
  const front: WallUnitFront = isTurned(best, CAB_M.width) ? "east" : "north";
  const target = frontTarget(placementsOf(best)[0], front, IEEE_484_WS_M);
  const dragged = applyOverridesToScene(scene, { [scene.cabinets[2].rackId]: target }, VOLTS);
  const maint = dragged.cabinets.flatMap((c) => c.violations).filter((v) => v.type === "maintenance_access");
  return [...checks,
    ["no candidate placedEnclosed; no scene unit carries an enclosed key", scene.cabinets.every((c) => !("enclosed" in c))
      && candidates.every((c) => !placedEnclosed(c)), `${candidates.length} candidates`],
    [`drag rack-3 to ${j(target)} (rack-1's front, 0.914 m): ≥ 1 maintenance_access`, maint.length >= 1,
      j(dragged.cabinets.flatMap((c) => c.violations.map((v) => `${v.type}@${v.placementIndex}`)))],
  ];
}

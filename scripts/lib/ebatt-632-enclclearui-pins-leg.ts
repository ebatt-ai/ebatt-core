/**
 * EBATT-632 (ENCLCLEARUI) §8.A RA-632d, split out of verify-ebatt-632-enclclearui.ts to keep it under 300 lines (plan
 * FB4-2, applied a second time; the ebatt-624/626 scripts/lib precedent). Part of the probe's one §8.A artefact.
 *
 * The undeclared bodies, built with the studio's own builders, keep their pre-change bytes: S1 CAB/RACK/DC
 * (buildOptimizeBody without `enclosed`, as the rack and DC call sites build them) and S3's equipment single slot, wall
 * 1 + 8 (= PRE_CHANGE_OVERFLOW_BODY) and "Separate open racks" (equipmentSpatialBody(…, 1, rackEnclosures, false), the
 * value `racks === undefined` gives). None carries batteryUnits. Each live response equals the in-process engine on
 * the same body (the route's dispatch), and bridging it flags nothing. Every input and pin is COPIED verbatim from its
 * test (enclosed-client-rule.test.ts:28–47, equipment-wall-mount.test.ts:139–147), never imported from it.
 *
 * Writes: 6 anonymous `spatial` uses (one fresh anon id each, through the probe's post()).
 */
import { createHash } from "node:crypto";
import { CUSTOM_600, VOLTS, type Check } from "./ebatt-624-enclui-persist-legs";
import { EQUIPMENT_RACK_PROFILES } from "../../src/lib/calculations/shared/equipment-rack-profiles";
import { buildOptimizeBody, chargerInclusiveCount, type OptimizeBodyInput } from "../../src/app/room-layout-3d/sector-wiring";
import { equipmentSpatialBody } from "../../src/app/room-layout-3d/generate-paths/equipment-generate";
import { bridgeCandidateToScene, placedEnclosed } from "../../src/lib/3d/spatial-bridge";
import { optimizationInputSchema } from "../../src/lib/spatial/schemas";
import { optimizeLayout } from "../../src/lib/spatial/layout-optimizer";
import { optimizeWallMountLayout } from "../../src/lib/spatial/wall-mount-layout";
import { optimizeEnclosureLayout } from "../../src/lib/spatial/enclosure-layout";
import type { LayoutOptimizationResult } from "../../src/lib/spatial/types";

/** One live spatial POST's outcome (the probe's post()). */
export interface Live { status: number; result: LayoutOptimizationResult | null; detail: string }

const MM = 1000;
const R8 = { length: 8, width: 6, height: 3 };
// S1 (enclosed-client-rule.test.ts:28–47): inputs and sha256(JSON.stringify(buildOptimizeBody(x))) pins.
const CAB: OptimizeBodyInput = { room: R8, batteryWidth: 0.137, batteryDepth: 0.228, batteryHeight: 0.213,
  batteryCount: chargerInclusiveCount(8, true), systemVoltage: 16, sectorPreset: "balanced" };
const RACK: OptimizeBodyInput = { room: R8, batteryWidth: 0.6, batteryDepth: 0.8, batteryHeight: 2.0,
  batteryCount: 4, systemVoltage: 48, sectorPreset: "industrial", unitWeightKg: 420 };
const DC: OptimizeBodyInput = { room: R8, batteryWidth: 1.8, batteryDepth: 0.8, batteryHeight: 2.0,
  batteryCount: 2, systemVoltage: 48, sectorPreset: "telecom" };
const PIN_CAB = "1fce3d64a5afb75b03d761c5c20db49c42e94fc92fa24b5f3598480f89cc1226";
const PIN_RACK = "71d986a6947d29ee480b299f4341847f40c50a9bc1c052c86e483af0a119bf68";
const PIN_DC = "5da2cdfe05f4c4445a9e61ca9ee46ee3d7561e333fc5e62765337a6c720b8f52";
// S3 (equipment-wall-mount.test.ts:139–147; its R8 is the same 8 × 6 × 3 room).
const RACK_FP = { width: 0.6, depth: 0.8, height: 2.0 };
const PRE_CHANGE_FLOOR_SHA256 = "2bb73422bb92901ee31034994397ac1752d23bfa155b7dcafce00706bb893993";
const PRE_CHANGE_WALL_OVF_SHA256 = "71e1a77b143711742c5fc9b898b77f7e8d2f35d7706553f2aa93bda0d56b03a7";
const PRE_CHANGE_SEP_SHA256 = "163485bd2abce02a2b079d7d388e9cbf132139cc5d5502028c64b6357312b83a";
const PRE_CHANGE_OVERFLOW_BODY = '{"room":{"length":8,"width":6,"height":3},"batteryWidth":0.6,"batteryDepth":0.45,"batteryHeight":1.8834000000000002,"batteryCount":9,"systemVoltage":48,"weights":{"spaceUtilization":0.4,"accessibility":0.3,"compliance":0.3},"firstUnit":{"mount":"wall"}}';

const sha = (v: unknown): string => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const P = (id: string): (typeof EQUIPMENT_RACK_PROFILES)[number] => EQUIPMENT_RACK_PROFILES.find((p) => p.id === id)!;

/** The route's dispatch (route.ts), in-process. */
export function engineOf(body: unknown): LayoutOptimizationResult {
  const b = optimizationInputSchema.parse(body);
  const { enclosures } = b;
  return enclosures ? optimizeEnclosureLayout({ ...b, enclosures })
    : b.firstUnit?.mount === "wall" ? optimizeWallMountLayout(b) : optimizeLayout(b);
}

/** RA-632d: `post` is the probe's anonymous spatial POST. */
export async function pinsLeg(post: (body: unknown) => Promise<Live>): Promise<Check[]> {
  const [floor, wall] = [P("floor-24u-600"), P("wall-12u-600")];
  const bodies: [string, unknown, string][] = [
    ["CAB", buildOptimizeBody(CAB), PIN_CAB], ["RACK", buildOptimizeBody(RACK), PIN_RACK], ["DC", buildOptimizeBody(DC), PIN_DC],
    ["equipment single slot", equipmentSpatialBody(R8, floor, VOLTS, "balanced", 1, undefined, false), PRE_CHANGE_FLOOR_SHA256],
    ["wall 1 + 8", equipmentSpatialBody(R8, wall, VOLTS, "balanced", 1 + 8, undefined, false), PRE_CHANGE_WALL_OVF_SHA256],
    ["separate open racks", equipmentSpatialBody(R8, floor, VOLTS, "balanced", 1, { footprint: RACK_FP, count: 2 }, false),
      PRE_CHANGE_SEP_SHA256],
  ];
  const checks: Check[] = [["wall 1 + 8 JSON = PRE_CHANGE_OVERFLOW_BODY", JSON.stringify(bodies[4][1]) === PRE_CHANGE_OVERFLOW_BODY]];
  for (const [name, body, pin] of bodies) {
    const live = await post(body);
    const b = body as { batteryWidth: number; batteryDepth: number; batteryHeight: number; batteryCount: number };
    const best = live.result?.bestCandidate ?? live.result?.candidates[0];
    const scene = best && live.result ? bridgeCandidateToScene(best, R8, { width: b.batteryWidth * MM,
      height: b.batteryHeight * MM, depth: b.batteryDepth * MM }, b.batteryCount, live.result.roomAnalysis, CUSTOM_600) : null;
    checks.push(
      [`${name}: sha256 = the pre-change pin, no batteryUnits`, sha(body) === pin && !JSON.stringify(body).includes("batteryUnits"),
        sha(body)],
      [`${name}: live 200 equals the in-process engine`, live.result !== null
        && JSON.stringify(live.result) === JSON.stringify(engineOf(body)), live.detail.slice(0, 60)],
      [`${name}: no candidate placedEnclosed; the bridged best flags nothing`, live.result !== null
        && live.result.candidates.every((c) => !placedEnclosed(c)) && scene !== null && scene.cabinets.every((c) => !("enclosed" in c)),
        `${live.result?.candidates.length ?? 0} candidates`]);
  }
  return checks;
}

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSceneGoldens, goldenSourceCandidates, GOLDEN_INPUT_IDS, type GoldenInputId } from "./fixtures/scene-golden-inputs";
import {
  checkSceneInvariants, validatedFootprintFailures, viewVolumeFailures, ORTHO_PADDING, type SceneInvariantExpectation,
} from "../scene-invariants";
import { CAMERA_PRESETS } from "../camera-presets";
import { bridgeEquipmentElevationToScene } from "../equipment-scene-bridge";
import type { SceneData } from "../scene-types";
import type { PowerComponentInput } from "../../components/types";
import type { EquipmentRackProfile, RackElevation, RackSlot } from "../../calculations/shared/ru-slotting-types";
import { EQUIPMENT_RACK_PROFILES } from "../../calculations/shared/equipment-rack-profiles";
import type { RoomAnalysis } from "../../../../generated/types";
import fixture from "../../../__tests__/calculations/fixtures/ru-slotting/components.json";

const G = buildSceneGoldens();
const C = goldenSourceCandidates();
const has = (failures: string[], needle: string): boolean => failures.some((f) => f.includes(needle));
function mutate(id: GoldenInputId, fn: (s: SceneData) => void): SceneData {
  const s = structuredClone(G[id].scene);
  fn(s);
  return s;
}

const EXPECT: Record<GoldenInputId, SceneInvariantExpectation> = {
  "cabinet-charger-envelope": { count: 4, chargerTag: "leftmost" },
  "cabinet-charger-clone": { count: 4, chargerTag: "leftmost" },
  rack: { count: 4 },
  dc: { count: 2 },
  "mechanical-handshake": { count: 2 },
};

// JSON widens literal unions (component_type, review_status): cast once here.
const ROWS = fixture as unknown as PowerComponentInput[];
const SUBRACK = "eltek-flatpack2-shelf-1u-4pos";
/** Private copy of the G1 slots in equipment-scene-bridge.test.ts (test helpers are not exported). */
const G1_SLOTS: RackSlot[] = [
  { startRu: 12, ruHeight: 1, componentId: "generic-meter-panel-1u", componentType: "meter_panel", label: "generic-meter-panel-1u", quantity: 1 },
  { startRu: 10, ruHeight: 2, componentId: "generic-mccb-panel-2u-125a", componentType: "mccb_panel", label: "generic-mccb-panel-2u-125a", quantity: 1 },
  { startRu: 9, ruHeight: 1, componentId: SUBRACK, componentType: "subrack", label: SUBRACK, quantity: 1, modulesFitted: 4 },
];
const ROOM_ANALYSIS: RoomAnalysis = {
  aspectRatio: 1.33, totalArea: 48, usableArea: 40, recommendedArrangement: "LINEAR", maxBatteryCount: 20,
};

function equipmentScene(profileId: string): SceneData {
  const profile = EQUIPMENT_RACK_PROFILES.find((p) => p.id === profileId) as EquipmentRackProfile;
  const elevation: RackElevation = {
    id: "elevation-1", profileId, templateId: "compact-wall", slots: G1_SLOTS, usedRu: 4, freeRu: 8,
    totalWeightKg: 21.5, totalHeatW: 340, moduleCount: 4, subrackCount: 1, rectifierKwInstalled: 8,
    scores: { heavyLow: 0.5, meterErgonomics: 0.9, contiguity: 1, headroom: 0.6, heatMargin: 0.4, composite: 0.7 },
    reviewStatus: "unreviewed", dataGaps: [],
  };
  return bridgeEquipmentElevationToScene({
    id: "layout-eq-1", arrangement: "LINEAR",
    positions: [{ x: 1, y: 1, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 }],
    rackCount: 1, requestedCount: 1, batteriesPerRow: 1,
    scores: { spaceUtilization: 0.1, accessibility: 1, compliance: 1, composite: 0.64 },
    effectiveRackWidth: 0.6, effectiveRackDepth: 0.45, violations: [], isValid: true,
  }, { length: 8, width: 6, height: 3 }, elevation, profile, ROWS, ROOM_ANALYSIS);
}

describe("scene invariants — ADR-035 piece 1 (EBATT-593 Sprint 5)", () => {
  it("should key the expectation table by exactly GOLDEN_INPUT_IDS", () => {
    expect(Object.keys(EXPECT).sort()).toEqual([...GOLDEN_INPUT_IDS].sort());
  });

  it.each(GOLDEN_INPUT_IDS)("should pass every invariant on the %s golden", (id) => {
    expect(checkSceneInvariants(G[id].scene, EXPECT[id])).toEqual([]);
  });

  it("should detect one seeded defect per invariant", () => {
    const clone = (id: GoldenInputId, fn: (s: SceneData) => void): string[] => checkSceneInvariants(mutate(id, fn), EXPECT[id]);
    expect(has(checkSceneInvariants(G["cabinet-charger-clone"].scene, { count: 5, chargerTag: "leftmost" }), "count 4 != 5")).toBe(true);
    expect(has(clone("cabinet-charger-clone", (s) => { s.cabinets[1].position.x = s.cabinets[0].position.x; }), "overlap rack-0/rack-1")).toBe(true);
    expect(has(clone("cabinet-charger-clone", (s) => { s.cabinets[0].position.y = 0.1; }), "base y")).toBe(true);
    expect(has(clone("cabinet-charger-clone", (s) => { s.cabinets[2].rotation = Math.PI / 2; }), "mixed orientation")).toBe(true);
    expect(has(clone("dc", (s) => { s.cabinets[0].data.cabinet.width = 1.7; }), "rack-0 dims")).toBe(true);
    // `kind` is a narrowed discriminant; the seeded defect deliberately writes through it.
    expect(has(clone("cabinet-charger-clone", (s) => {
      (s.cabinets[0] as { kind: string }).kind = "cabinet";
      (s.cabinets[3] as { kind: string }).kind = "chargerCabinet";
    }), "charger tag not on the leftmost unit")).toBe(true);
    expect(has(clone("rack", (s) => {
      const u = s.cabinets[0];
      if (u.kind !== "openRack") throw new Error(`expected openRack, got ${u.kind}`);
      u.rack.perTierBatteryCounts = [8, 10, 10];
    }), "not filled bottom-up")).toBe(true);
    expect(has(clone("cabinet-charger-clone", (s) => { s.cabinets[0].position.x = 10; }), "outside the plan view volume")).toBe(true);
  });

  it.each(GOLDEN_INPUT_IDS)("should draw every unit of the %s golden on its validated slot (EBATT-619)", (id) => {
    expect(validatedFootprintFailures(G[id].scene, C[id])).toEqual([]);
    expect(checkSceneInvariants(G[id].scene, { ...EXPECT[id], candidate: C[id] })).toEqual([]);
  });

  it("should check enclosure units (rackIndex >= 1) against enclosureFootprint (EBATT-623)", () => {
    const id = "cabinet-charger-clone";
    const base = C[id];
    const at = (width: number): string[] => validatedFootprintFailures(G[id].scene, {
      ...base, enclosureFootprint: { width, depth: base.effectiveRackDepth, height: 2 },
    });
    expect(at(base.effectiveRackWidth)).toEqual([]);
    const expected = base.positions.filter((p) => p.rackIndex >= 1).map((p) => p.rackId);
    expect(expected.length).toBeGreaterThan(0);
    const narrow = at(base.effectiveRackWidth - 0.2);
    expect(narrow).toHaveLength(expected.length);
    for (const rackId of expected) expect(has(narrow, `${rackId} drawn`)).toBe(true);
    const cabinetId = base.positions.find((p) => p.rackIndex === 0)?.rackId;
    expect(narrow.some((f) => f.startsWith(`${cabinetId} `))).toBe(false);
    expect(validatedFootprintFailures(G[id].scene, base)).toEqual([]);
  });

  it("should report a unit drawn off its validated slot (pre-fix frame, quarter turn)", () => {
    const id = "cabinet-charger-clone";
    const check = (fn: (s: SceneData) => void): string[] => validatedFootprintFailures(mutate(id, fn), C[id]);
    // −half the 1.0 × 0.6 footprint: the corner-as-centre frame EBATT-619 removed.
    const shifted = check((s) => { s.cabinets[1].position.x -= 0.5; s.cabinets[1].position.z -= 0.3; });
    expect(has(shifted, "rack-1 drawn")).toBe(true);
    expect(has(shifted, "off validated slot")).toBe(true);
    expect(has(check((s) => { s.cabinets[1].rotation = Math.PI / 2; }), "rack-1 drawn")).toBe(true);
    expect(has(checkSceneInvariants(mutate(id, (s) => { s.cabinets[1].position.x -= 0.5; }), { ...EXPECT[id], candidate: C[id] }), "rack-1 drawn")).toBe(true);
  });

  it("should report a unit whose rackId the candidate does not hold", () => {
    const c = C["cabinet-charger-clone"];
    const partial = { ...c, positions: c.positions.filter((p) => p.rackId !== "rack-1") };
    expect(validatedFootprintFailures(G["cabinet-charger-clone"].scene, partial)).toEqual(["rack-1 has no validated position"]);
  });

  it("should hold the committed rack golden at two rows of two with unchanged tier counts", () => {
    const committed = JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/scene-goldens.json", import.meta.url)), "utf8")) as Record<GoldenInputId, { scene: SceneData }>;
    const rack = committed.rack.scene;
    expect(checkSceneInvariants(rack, { count: 4 })).toEqual([]);
    expect(new Set(rack.cabinets.map((u) => u.position.z)).size).toBe(2);
    expect(rack.cabinets.map((u) => (u.kind === "openRack" ? u.rack.perTierBatteryCounts : null)))
      .toEqual([[10, 10, 8], [10, 10, 8], [10, 10, 7], [10, 10, 7]]);
  });

  it("should pass a wall-mounted equipment rack at its mounting height and flag it on the floor", () => {
    const wall = equipmentScene("wall-12u-600");
    expect(checkSceneInvariants(wall, { count: 1 })).toEqual([]);
    const dropped = structuredClone(wall);
    dropped.cabinets[0].position.y = 0;
    expect(has(checkSceneInvariants(dropped, { count: 1 }), "base y")).toBe(true);
    expect(checkSceneInvariants(equipmentScene("floor-24u-600"), { count: 1 })).toEqual([]);
  });

  it("should mirror apply-preset's ORTHO_PADDING literal", () => {
    expect(ORTHO_PADDING).toBe(1.3);
    const src = readFileSync(resolve(process.cwd(), "src/lib/3d/apply-preset.ts"), "utf8");
    expect(src).toContain("const ORTHO_PADDING = 1.3;");
  });

  it("should fail loudly on an orthographic preset ORTHO_AXES does not model", () => {
    const front = CAMERA_PRESETS.find((p) => p.name === "front");
    if (!front) throw new Error("front preset missing");
    const scene = G["cabinet-charger-clone"].scene;
    expect(viewVolumeFailures(scene)).toEqual([]);
    expect(viewVolumeFailures(scene, [...CAMERA_PRESETS, { ...front, name: "elevation-test" }]))
      .toContain("unmodelled orthographic preset elevation-test");
  });
});

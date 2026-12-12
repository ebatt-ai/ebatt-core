import { describe, it, expect } from "vitest";
import { DEFAULT_CLEARANCES } from "../cabinet-templates";
import {
  fitBatteriesBelowEquipment, withBatteriesInCabinet, type InCabinetBattery, type InCabinetFitInput,
} from "../battery-in-cabinet";
import {
  batteryTierMeshes, equipmentRackMeshes, ruBaseM, slotSpanM, IN_CABINET_BATTERY_COLOR, IN_CABINET_SHELF_COLOR,
} from "../equipment-rack-geometry";
import { bridgeEquipmentElevationToScene } from "../equipment-scene-bridge";
import type { EquipmentRackSceneData, SceneData } from "../scene-types";
import { equipmentDrawingInputsFromScene, projectEquipmentRack } from "../../drawings/project-equipment-rack";
import { requestSchema } from "@/app/api/v1/projects/[id]/drawings/_shared";
import type { LayoutCandidate } from "../../spatial/types";
import type { PowerComponentInput } from "../../components/types";
import type { RackElevation } from "../../calculations/shared/ru-slotting-types";
import type { RoomAnalysis } from "../../../../generated/types";
import fixture from "../../../__tests__/calculations/fixtures/ru-slotting/components.json";
import { EQUIPMENT_RACK_PROFILES } from "@/lib/calculations/shared/equipment-rack-profiles";

// Case-19 fixture, duplicated from battery-in-cabinet.test.ts (test files do not import each other):
// floor-42u-800 with a 1U meter panel at RU 42, four 173 × 330 × 220 mm blocks, DEFAULT_CLEARANCES.
const F42 = EQUIPMENT_RACK_PROFILES.find((p) => p.id === "floor-42u-800")!;
const BLOCK: InCabinetBattery = { widthMm: 173, depthMm: 330, heightMm: 220, weightKg: 30 };
/** = CLEARANCE_PRESETS.data_centre plus between_cabinets: 300 mm terminal clearance fits no tier here. */
const DC_CLEARANCES: typeof DEFAULT_CLEARANCES = {
  rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10,
};
// JSON widens literal unions (component_type, review_status): cast once here.
const ROWS = fixture as unknown as PowerComponentInput[];
const roomAnalysis: RoomAnalysis = {
  aspectRatio: 1.33, totalArea: 48, usableArea: 40, recommendedArrangement: "LINEAR", maxBatteryCount: 20,
};
const ELEVATION: RackElevation = {
  id: "elevation-1", profileId: "floor-42u-800", templateId: "compact-wall",
  slots: [{ startRu: 42, ruHeight: 1, componentId: "generic-meter-panel-1u", componentType: "meter_panel", label: "generic-meter-panel-1u", quantity: 1 }],
  usedRu: 1, freeRu: 41, totalWeightKg: 3, totalHeatW: 10, moduleCount: 0, subrackCount: 0, rectifierKwInstalled: 0,
  scores: { heavyLow: 0.5, meterErgonomics: 0.9, contiguity: 1, headroom: 0.6, heatMargin: 0.4, composite: 0.7 },
  reviewStatus: "unreviewed", dataGaps: [],
};
const CANDIDATE: LayoutCandidate = {
  id: "layout-eq-1", arrangement: "LINEAR",
  positions: [{ x: 1, y: 1, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 }],
  rackCount: 1, requestedCount: 1, batteriesPerRow: 1,
  scores: { spaceUtilization: 0.1, accessibility: 1, compliance: 1, composite: 0.64 },
  effectiveRackWidth: 0.6, effectiveRackDepth: 0.45, violations: [], isValid: true,
};
const bridgeScene = (): SceneData =>
  bridgeEquipmentElevationToScene(CANDIDATE, { length: 8, width: 6, height: 3 }, ELEVATION, F42, ROWS, roomAnalysis);
const fitInput = (o: Partial<InCabinetFitInput> = {}): InCabinetFitInput => ({
  profile: F42, occupiedStartRus: [42], equipmentWeightKg: 0, battery: BLOCK,
  clearances: DEFAULT_CLEARANCES, required: 4, stringSize: 4, stringSizeSource: "voltage",
  chemistry: "VRLA", ...o,
});
const elevationOf = (scene: SceneData): EquipmentRackSceneData => {
  const u = scene.cabinets[0];
  if (u.kind !== "equipmentRack") throw new Error(`expected an equipmentRack unit, got ${u.kind}`);
  return u.elevation;
};

const scene = withBatteriesInCabinet(bridgeScene(), fitBatteriesBelowEquipment(fitInput()), BLOCK, DEFAULT_CLEARANCES);
const el = elevationOf(scene);
const meshes = batteryTierMeshes(el);
const blocks = meshes.filter((m) => m.family === "battery");
const shelves = meshes.filter((m) => m.family === "shelf");
const bottom = (m: { size: number[]; position: number[] }): number => m.position[1] - m.size[1] / 2;
const top = (m: { size: number[]; position: number[] }): number => m.position[1] + m.size[1] / 2;

describe("batteryTierMeshes (EBATT-606 Sprint 4)", () => {
  it("should start from the case-19 fit of two tiers of two blocks", () => {
    expect(el.batteryTiers?.perTier).toEqual([2, 2]);
  });

  it("should emit one shelf per tier and one block mesh per battery (case 29)", () => {
    expect(shelves.map((m) => m.key)).toEqual(["battery-shelf-0", "battery-shelf-1"]);
    expect(shelves.every((m) => m.color === IN_CABINET_SHELF_COLOR)).toBe(true);
    expect(blocks.map((m) => m.key)).toEqual(["battery-0-0", "battery-0-1", "battery-1-0", "battery-1-1"]);
    for (const b of blocks) {
      expect(b.color).toBe(IN_CABINET_BATTERY_COLOR);
      [0.173, 0.22, 0.33].forEach((v, i) => expect(b.size[i]).toBeCloseTo(v, 9));
    }
  });

  it("should seat tier 0 on the RU-zone floor and tier 1 one pitch higher (case 30)", () => {
    expect(ruBaseM(el)).toBeCloseTo(0.1, 9);
    expect(bottom(shelves[0])).toBeCloseTo(0.1, 9);
    expect(bottom(blocks[2])).toBeCloseTo(0.1 + 0.41 + 0.01, 9);
  });

  it("should keep the terminal clearance below the lowest slot on the drawn geometry (case 31, rule 2)", () => {
    const lowest = Math.min(...el.slots.map((s) => slotSpanM(el, s).y0));
    const highestTop = Math.max(...blocks.map(top));
    expect(highestTop).toBeCloseTo(0.74, 9);
    expect(highestTop + DEFAULT_CLEARANCES.above_terminals / 1000).toBeLessThanOrEqual(lowest);
  });

  it("should keep every block inside the shelf width and the rack depth (case 32)", () => {
    for (const b of blocks) {
      expect(Math.abs(b.position[0]) + b.size[0] / 2).toBeLessThanOrEqual(0.225 + 1e-9);
      expect(Math.abs(b.position[2]) + b.size[2] / 2).toBeLessThanOrEqual(el.depthM / 2 + 1e-9);
    }
  });

  it("should leave the rack meshes unchanged without tiers and append the tiers last (case 33)", () => {
    const { batteryTiers: _omitted, ...withoutTiers } = el;
    const plain = equipmentRackMeshes(elevationOf(bridgeScene()), { compliant: true });
    const stripped = equipmentRackMeshes(withoutTiers, { compliant: true });
    expect(stripped.map((m) => m.key)).toEqual(plain.map((m) => m.key));
    expect(stripped).toEqual(plain);
    expect(equipmentRackMeshes(el, { compliant: true })).toEqual([...plain, ...meshes]);
  });
});

describe("E-01 battery tiers (EBATT-606 Sprint 4)", () => {
  const plainInputs = equipmentDrawingInputsFromScene(bridgeScene())!;
  const tierInputs = equipmentDrawingInputsFromScene(scene)!;

  it("should draw two shelves and the four front-row blocks with one caption (case 34)", () => {
    const plain = projectEquipmentRack(plainInputs);
    const tiers = projectEquipmentRack(tierInputs);
    expect(tiers.rects.length).toBe(plain.rects.length + 6);
    const extra = tiers.labels.filter((l) => !plain.labels.some((p) => p.text === l.text));
    expect(extra).toHaveLength(1);
    expect(extra[0].text).toBe("Batteries: 4 blocks on 2 shelves (2 + 2), lowest 19 RU");
  });

  it("should omit batteryTiers for a scene without tiers, keeping the canonical JSON (case 35)", () => {
    expect("batteryTiers" in plainInputs).toBe(false);
    const countZero = withBatteriesInCabinet(
      // BUGFIX-1655: a block too wide for the shelf leaves no space, so the fit is still count 0.
      bridgeScene(), fitBatteriesBelowEquipment(fitInput({ clearances: DC_CLEARANCES, battery: { ...BLOCK, widthMm: 420 } })), BLOCK, DC_CLEARANCES,
    );
    expect(JSON.stringify(equipmentDrawingInputsFromScene(countZero))).toBe(JSON.stringify(plainInputs));
  });

  it("should convert the tiers to mm and pass the wire schema (case 35b)", () => {
    expect(tierInputs.batteryTiers).toEqual({
      blockWidthMm: 173, blockHeightMm: 220, gapMm: 10, shelfMm: 10, tierPitchMm: 410, blocksAcross: 2, perTier: [2, 2],
    });
    const equipmentSchema = requestSchema.shape.equipment.unwrap();
    expect(equipmentSchema.parse(tierInputs)).toEqual(tierInputs);
    const tooMany = { ...tierInputs, batteryTiers: { ...tierInputs.batteryTiers!, perTier: Array(61).fill(1) } };
    expect(equipmentSchema.safeParse(tooMany).success).toBe(false);
  });
});

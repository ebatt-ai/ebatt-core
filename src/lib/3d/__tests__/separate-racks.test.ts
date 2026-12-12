/** EBATT-626 (ENCLRACK) Sprint 2: separate open racks on an equipment scene — spec §5 Sprint 2 cases 9–15.
 *  The equipment-scene setup is copied from separate-enclosures.test.ts, not imported. */
import { describe, expect, it } from "vitest";
import type { DEFAULT_CLEARANCES } from "../cabinet-templates";
import { withBatteriesInCabinet, type InCabinetBattery } from "../battery-in-cabinet";
import {
  rackDataUnreviewedNote, rackFootprintM, racksUnseatedNote, separateRackBomLines, separateRacksFit,
  separateRacksH2Note, separateRacksSizingSentence, separateRacksSummary, withSeparateRacks, type SeparateRackSet, type SeparateRacksFitInput,
} from "../separate-racks";
import { bridgeEquipmentElevationToScene } from "../equipment-scene-bridge";
import { generateBom } from "../bom-generator";
import { distributeRackBatteries } from "../rack-scene-bridge";
import { checkSceneInvariants } from "../scene-invariants";
import { sceneToRoomPlan } from "../scene-to-room-plan";
import type { BatteriesInCabinetSummary, SceneData } from "../scene-types";
import { optimizeEnclosureLayout } from "../../spatial/enclosure-layout";
import { optimizationInputSchema } from "../../spatial/schemas";
import type { LayoutCandidate } from "../../spatial/types";
import type { PowerComponentInput } from "../../components/types";
import type { RackElevation } from "../../calculations/shared/ru-slotting-types";
import fixture from "../../../__tests__/calculations/fixtures/ru-slotting/components.json";
import { RACK_BATTERY_MM, RACK_CONFIG, RACK_FRAME } from "./fixtures/scene-golden-inputs";
import { EQUIPMENT_RACK_PROFILES } from "@/lib/calculations/shared/equipment-rack-profiles";
import { equipmentSpatialBody } from "@/app/room-layout-3d/generate-paths/equipment-generate";

const ROWS = fixture as unknown as PowerComponentInput[];
const F24 = EQUIPMENT_RACK_PROFILES.find((p) => p.id === "floor-24u-600")!;
/** The rack fixture's block (RACK_BATTERY_MM), 25 kg as in RACK_CONFIG's J1 weight. */
const BLOCK: InCabinetBattery = {
  widthMm: RACK_BATTERY_MM.width, depthMm: RACK_BATTERY_MM.depth, heightMm: RACK_BATTERY_MM.height, weightKg: 25,
};
const DC_CLEARANCES: typeof DEFAULT_CLEARANCES = {
  rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10,
};
/** Pinned: 8 × 6 × 3 m places only 3 of the 4 racks beside the floor-24u-600 cabinet; 10 × 8 × 3 m places all 4. */
const ROOM = { length: 10, width: 8, height: 3 };
/** separate-enclosures.test.ts's elevation, with the meter at the profile's top RU. */
const elevation = (profileId: string, topRu: number): RackElevation => ({
  id: "elevation-1", profileId, templateId: "compact-wall",
  slots: [{ startRu: topRu, ruHeight: 1, componentId: "generic-meter-panel-1u", componentType: "meter_panel", label: "generic-meter-panel-1u", quantity: 1 }],
  usedRu: 1, freeRu: topRu - 1, totalWeightKg: 3, totalHeatW: 10, moduleCount: 0, subrackCount: 0, rectifierKwInstalled: 0,
  scores: { heavyLow: 0.5, meterErgonomics: 0.9, contiguity: 1, headroom: 0.6, heatMargin: 0.4, composite: 0.7 },
  reviewStatus: "unreviewed", dataGaps: [],
});
const SET: SeparateRackSet = { config: RACK_CONFIG, frame: RACK_FRAME };
const K = RACK_CONFIG.racksNeeded;
/** The J1 fixture count (110 blocks → racksNeeded 4 at 30 per rack). */
const REQUIRED = 110;
const fitInput = (o: Partial<SeparateRacksFitInput> = {}): SeparateRacksFitInput => ({
  required: REQUIRED, stringSize: REQUIRED, stringSizeSource: "total", chemistry: "VRLA", ...o,
});
const summaryOf = (s: SceneData): BatteriesInCabinetSummary => s.equipmentRack!.batteriesInCabinet!;

describe("rackFootprintM / separateRacksFit — EBATT-626 (cases 9–10)", () => {
  it("should give the frame's outer footprint and height in metres (case 9)", () => {
    expect(rackFootprintM(SET)).toEqual({ width: 2.44, depth: 0.86, height: RACK_FRAME.height_mm / 1000 });
  });

  it("should put every block in overflow with no in-cabinet fit and no data gap (case 10)", () => {
    expect(separateRacksFit(fitInput(), SET)).toMatchObject({
      zoneHeightMm: 0, tierPitchMm: 0, tiersMax: 0, blocksAcross: 0, blocksDeep: 0, perTierMax: 0, capacity: 0,
      count: 0, perTier: [], clearAboveMm: 0, overflow: REQUIRED, required: REQUIRED, dataGaps: [],
    });
  });

  it.each(["LiFePO4", "VRLA", "VLA", "NiCd", null] as const)("should note hydrogen for %s unless LiFePO4 (case 10)", (chemistry) => {
    const has = separateRacksFit(fitInput({ chemistry }), SET).notes.includes(separateRacksH2Note(REQUIRED));
    expect(has).toBe(chemistry !== "LiFePO4");
  });

  it("should note unreviewed rack data unless the frame is verified (case 10)", () => {
    expect(separateRacksFit(fitInput(), SET).notes).toContain(rackDataUnreviewedNote(RACK_CONFIG.frameName));
    const verified = { ...SET, config: { ...RACK_CONFIG, reviewStatus: "verified" as const } };
    expect(separateRacksFit(fitInput({ chemistry: "LiFePO4" }), verified).notes).toEqual([]);
  });
});

describe("withSeparateRacks — EBATT-626 open racks on an equipment scene (cases 11–15)", () => {
  const fit = separateRacksFit(fitInput(), SET);
  const parsed = optimizationInputSchema.parse({ ...equipmentSpatialBody(ROOM, F24, 48, "balanced", 1),
    enclosures: { footprint: rackFootprintM(SET), count: K } });
  const res = optimizeEnclosureLayout({ ...parsed, enclosures: parsed.enclosures! });
  const best = res.bestCandidate as LayoutCandidate;
  const plain = bridgeEquipmentElevationToScene(best, ROOM, elevation("floor-24u-600", 24), F24, ROWS, res.roomAnalysis);
  const base = withBatteriesInCabinet(plain, fit, BLOCK, DC_CLEARANCES);
  const compose = (c: LayoutCandidate): SceneData =>
    withSeparateRacks(base, c, ROOM, res.roomAnalysis, BLOCK, SET, DC_CLEARANCES);
  const scene = compose(best);
  const racks = scene.cabinets.flatMap((c) => (c.kind === "openRack" ? [c] : []));

  it("should place the cabinet and all K racks in the pinned room (case 11 precondition)", () => {
    expect(best.positions).toHaveLength(1 + K);
    expect(best.enclosureFootprint).toBeDefined();
  });

  it("should draw K open racks on their validated slots, turned with the cabinet (case 11)", () => {
    expect(scene.cabinets.map((c) => c.kind)).toEqual(["equipmentRack", ...Array(K).fill("openRack")]);
    expect(racks.every((r) => r.rack.frameId === RACK_CONFIG.frameId)).toBe(true);
    expect(racks.every((r) => r.rotation === scene.cabinets[0].rotation)).toBe(true);
    expect(checkSceneInvariants(scene, { count: 1 + K, candidate: best })).toEqual([]);
  });

  it("should seat min(required, K × rackCapacity) blocks per tier as the rack engine does (case 12)", () => {
    expect(racks.reduce((n, r) => n + r.batteryCount, 0)).toBe(Math.min(REQUIRED, K * RACK_CONFIG.rackCapacity));
    expect(racks.map((r) => r.rack.perTierBatteryCounts))
      .toEqual(distributeRackBatteries(REQUIRED, K, RACK_CONFIG.perTierCapacity));
  });

  it("should record the rack set and the racks placed, and keep the scene out of rack mode (case 13)", () => {
    expect(summaryOf(scene).separateRacks).toEqual(separateRacksSummary(SET));
    expect(summaryOf(scene).overflowCabinets).toBe(K);
    expect(scene.cabinets.some((c) => c.kind === "equipmentRack" && c.elevation.batteryTiers)).toBe(false);
    expect(scene.rackConfig).toBeUndefined();
    const plan = sceneToRoomPlan(scene).cabinets;
    expect(plan).toHaveLength(1 + K);
    expect(plan.slice(1).every((u) => u.role === "battery")).toBe(true);
  });

  it("should note the unseated blocks when the room holds fewer racks (case 14)", () => {
    const fewer = compose({ ...best, positions: best.positions.slice(0, K) });
    const seated = fewer.cabinets.reduce((n, c) => n + (c.kind === "openRack" ? c.batteryCount : 0), 0);
    expect(seated).toBeLessThan(REQUIRED);
    expect(summaryOf(fewer).overflowCabinets).toBe(K - 1);
    expect(summaryOf(fewer).notes.at(-1)).toBe(racksUnseatedNote(REQUIRED - seated, REQUIRED, K - 1));
    const none = compose({ ...best, positions: best.positions.slice(0, 1) });
    expect(summaryOf(none).overflowCabinets).toBe(0);
    expect(summaryOf(none).notes.at(-1)).toContain("no open rack");
  });

  it("should return a scene without the equipment batteries summary unchanged (case 15)", () => {
    expect(withSeparateRacks(plain, best, ROOM, res.roomAnalysis, BLOCK, SET, DC_CLEARANCES)).toBe(plain);
  });

  // Sprint 3: nested here to reuse the scene above (plan adaptation 1), not a copied recipe in a new file.
  describe("separateRackBomLines / separateRacksSizingSentence — EBATT-626 (cases 16–18)", () => {
    const racksOf = (s: SceneData) => summaryOf(s).separateRacks!;
    /** Pinned in full; not built from the function under test. */
    const HEAD = "110 blocks on separate open racks: 4 × EnerSys 3-Tier 2-Row Seismic Battery Rack (3 tiers, up to 30 blocks per rack)";

    it("should list frame, battery, tier deck and seismic kit for the racks placed (case 16)", () => {
      const bom = separateRackBomLines(scene, racksOf(scene), 30);
      expect(bom.lines.map((l) => l.category)).toEqual(["frame", "battery", "shelf", "seismic-kit"]);
      const [frame, battery, shelf, kit] = bom.lines;
      expect(frame).toMatchObject({ model: RACK_CONFIG.frameName, quantity: K, weightKg: 178, dimensions: "2440 × 860 × 1600 mm" });
      // BLOCK is RACK_BATTERY_MM (210 W × 175 D × 220 H mm).
      expect(battery).toMatchObject({ quantity: REQUIRED, weightKg: 30, dimensions: "210 × 175 × 220 mm" });
      expect(shelf.quantity).toBe(3 * K);
      expect(kit).toMatchObject({ model: "IEEE 693 Moderate", quantity: K });
      expect(bom.framesKg).toBe(178 * K);
      expect(bom.blocks).toBe(REQUIRED);
    });

    it("should give null frame weight when unknown and nothing for a scene without open racks (case 16)", () => {
      const noWeight = separateRacksSummary({ ...SET, frame: { ...RACK_FRAME, frame_weight_kg: null } });
      expect(separateRackBomLines(scene, noWeight, 30).framesKg).toBeNull();
      expect(separateRackBomLines(base, racksOf(scene), 30))
        .toEqual({ lines: [], blocks: 0, shelves: 0, footprintM2: 0, framesKg: 0 });
    });

    it("should state the rack set, and how many were placed when the room holds fewer (case 17)", () => {
      expect(separateRacksSizingSentence(summaryOf(scene), racksOf(scene))).toBe(HEAD);
      const fewer = compose({ ...best, positions: best.positions.slice(0, K) });
      expect(separateRacksSizingSentence(summaryOf(fewer), racksOf(fewer))).toBe(`${HEAD}; 3 of 4 placed`);
    });

    it("should use the singular for one block (case 18)", () => {
      expect(separateRacksSizingSentence({ ...summaryOf(scene), required: 1 }, racksOf(scene)))
        .toMatch(/^1 block on separate open racks: /);
    });

    it("should name the open-rack battery row from SceneData.batteryModel (EBATT-635 S5 cases 5, 6)", () => {
      const named = { ...scene, batteryModel: "M" };
      expect(separateRackBomLines(named, racksOf(scene), 30).lines[1]).toMatchObject({ category: "battery", model: "M" });
      const battery = generateBom(named).lineItems.filter((l) => l.category === "battery");
      expect(battery.map((l) => [l.description, l.model])).toEqual([["Battery (on open racks)", "M"]]);
      expect(separateRackBomLines(scene, racksOf(scene), 30).lines[1].model).toBe("Battery");
    });
  });
});

/** EBATT-635 (BATTID) Sprint 5: every studio BOM battery row reads bomBatteryModel — spec §5 Sprint 5 cases 1–3
 *  and 6 (cabinet and rack scenes). Cases 4–5 (equipment in-cabinet, overflow, open racks) are appended to
 *  battery-overflow.test.ts and separate-racks.test.ts, which already build those scenes (plan F5-3). */
import { describe, expect, it } from "vitest";
import { bomBatteryModel, UNKNOWN_BATTERY_MODEL } from "../bom-lines";
import { generateBom } from "../bom-generator";
import { bridgeCandidateToScene } from "../spatial-bridge";
import { bridgeRackCandidateToScene } from "../rack-scene-bridge";
import type { SceneData } from "../scene-types";
import {
  candidate, GOLDEN_BATTERY_MM, GOLDEN_CABINET, RACK_BATTERY_MM, RACK_CONFIG, RACK_FRAME, ROOM, ROOM_ANALYSIS,
} from "./fixtures/scene-golden-inputs";

/** scene-golden-inputs' cabinet golden scene, before the charger wiring. */
const cabinetScene = (): SceneData =>
  bridgeCandidateToScene(candidate("bom-cabinet", 4, 1.0, 0.6), ROOM, GOLDEN_BATTERY_MM, 40, ROOM_ANALYSIS, GOLDEN_CABINET);
/** scene-golden-inputs' rack golden scene (two rows of two). */
const rackScene = (): SceneData =>
  bridgeRackCandidateToScene(
    candidate("bom-rack", 4, 2.44, 0.86, 2.6, 2), ROOM, RACK_BATTERY_MM, 110, ROOM_ANALYSIS, RACK_CONFIG, RACK_FRAME,
  );
const batteryModels = (scene: SceneData): string[] =>
  generateBom(scene).lineItems.filter((l) => l.category === "battery").map((l) => l.model);
const withSceneBatteryName = (scene: SceneData, name: string): SceneData => ({
  ...scene,
  cabinets: scene.cabinets.map((c) => ({ ...c, data: { ...c.data, battery: { ...c.data.battery, name } } })),
});

describe("bomBatteryModel — EBATT-635 §4.6 precedence (case 1)", () => {
  it("should prefer the committing form's model over the scene's battery name", () => {
    expect(bomBatteryModel({ batteryModel: "M" }, "N")).toBe("M");
  });

  it("should fall back to the scene's battery name, then to UNKNOWN_BATTERY_MODEL", () => {
    expect(bomBatteryModel({}, "N")).toBe("N");
    expect(bomBatteryModel({}, "Battery")).toBe("Battery");
    expect(bomBatteryModel({})).toBe("Battery");
    expect(UNKNOWN_BATTERY_MODEL).toBe("Battery");
  });
});

describe("generateBom battery rows — EBATT-635 Sprint 5 (cases 2, 3, 6)", () => {
  it("should name the cabinet-mode battery row from SceneData.batteryModel, else \"Battery\" (case 2)", () => {
    expect(batteryModels({ ...cabinetScene(), batteryModel: "M" })).toEqual(["M"]);
    expect(batteryModels(cabinetScene())).toEqual(["Battery"]);
  });

  it("should name the rack-mode battery row from SceneData.batteryModel (case 3)", () => {
    const scene = rackScene();
    expect(scene.rackConfig).toBeDefined(); // precondition: the rack branch of generateBom
    expect(batteryModels({ ...scene, batteryModel: "M" })).toEqual(["M"]);
    expect(batteryModels(scene)).toEqual(["Battery"]);
  });

  it("should keep the scene's own battery name when no model was committed (case 6)", () => {
    expect(batteryModels(withSceneBatteryName(cabinetScene(), "GNB X"))).toEqual(["GNB X"]);
    expect(batteryModels(withSceneBatteryName({ ...cabinetScene(), batteryModel: "M" }, "GNB X"))).toEqual(["M"]);
  });

  it("should leave no \"Battery\" battery row on a cabinet or rack scene with a model (case 6)", () => {
    for (const scene of [cabinetScene(), rackScene()]) {
      const models = batteryModels({ ...scene, batteryModel: "M" });
      expect(models.length).toBeGreaterThan(0);
      expect(models).not.toContain("Battery");
    }
  });
});

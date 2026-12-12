import { describe, it, expect } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CAMERA_PRESETS,
  elevationFrame,
  FRONT_ELEVATION,
  FRONT_ELEVATION_PRESET,
  getPresetByName,
  presetsFor,
  RACK_3D,
  RACK_3D_MARGIN,
  RACK_3D_PRESET,
  rack3dDirection,
  rack3dPose,
  sceneBoundsFor,
  type CameraPreset,
  type SceneBounds,
  type SceneFocus,
} from "@/lib/3d/camera-presets";
import { checkSceneInvariants, viewVolumeFailures } from "@/lib/3d/scene-invariants";
import { bridgeEquipmentElevationToScene } from "@/lib/3d/equipment-scene-bridge";
import type { PositionedUnit, SceneData } from "@/lib/3d/scene-types";
import { buildSceneGoldens } from "@/lib/3d/__tests__/fixtures/scene-golden-inputs";
import type { PowerComponentInput } from "@/lib/components/types";
import type { EquipmentRackProfile, RackElevation, RackSlot } from "@/lib/calculations/shared/ru-slotting-types";
import { EQUIPMENT_RACK_PROFILES } from "@/lib/calculations/shared/equipment-rack-profiles";
import type { RoomAnalysis } from "@/../generated/types";
import fixture from "./calculations/fixtures/ru-slotting/components.json";

const ROOM: SceneBounds = { length: 5, width: 4, height: 3 };
const SQUARE_ROOM: SceneBounds = { length: 6, width: 6, height: 3 };
const TALL_ROOM: SceneBounds = { length: 3, width: 3, height: 8 };

describe("CAMERA_PRESETS", () => {
  it("has 5 presets", () => {
    expect(CAMERA_PRESETS).toHaveLength(5);
  });

  it("plan preset looks straight down (Y-axis) and is orthographic", () => {
    const plan = CAMERA_PRESETS[0];
    expect(plan.name).toBe("plan");
    expect(plan.orthographic).toBe(true);

    const [px, py, pz] = plan.getPosition(ROOM);
    expect(px).toBe(0);
    expect(py).toBeGreaterThan(0);
    expect(pz).toBe(0);

    const [tx, ty, tz] = plan.getTarget(ROOM);
    expect(tx).toBe(0);
    expect(ty).toBe(0);
    expect(tz).toBe(0);
  });

  it("front preset looks along +Z axis and is orthographic", () => {
    const front = CAMERA_PRESETS[1];
    expect(front.name).toBe("front");
    expect(front.orthographic).toBe(true);

    const [px, py, pz] = front.getPosition(ROOM);
    expect(px).toBe(0);
    expect(py).toBe(ROOM.height / 2);
    expect(pz).toBeGreaterThan(0);

    const [tx, , tz] = front.getTarget(ROOM);
    expect(tx).toBe(0);
    expect(tz).toBe(0);
  });

  it("side preset looks along +X axis and is orthographic", () => {
    const side = CAMERA_PRESETS[2];
    expect(side.name).toBe("side");
    expect(side.orthographic).toBe(true);

    const [px, py, pz] = side.getPosition(ROOM);
    expect(px).toBeGreaterThan(0);
    expect(py).toBe(ROOM.height / 2);
    expect(pz).toBe(0);
  });

  it("isometric preset uses perspective camera", () => {
    const iso = CAMERA_PRESETS[3];
    expect(iso.name).toBe("isometric");
    expect(iso.orthographic).toBe(false);

    const [px, py, pz] = iso.getPosition(ROOM);
    expect(px).toBeGreaterThan(0);
    expect(py).toBeGreaterThan(0);
    expect(pz).toBeGreaterThan(0);
  });

  it("plan preset distance scales with largest room dimension", () => {
    const plan = getPresetByName("plan")!;
    const [, y1] = plan.getPosition(ROOM);
    const [, y2] = plan.getPosition(TALL_ROOM);
    // Tall room has max dim 8 vs ROOM max dim 5
    expect(y2).toBeGreaterThan(y1);
  });

  it("front/side distance scales with room footprint", () => {
    const front = getPresetByName("front")!;
    const [, , z1] = front.getPosition(ROOM);
    const [, , z2] = front.getPosition(SQUARE_ROOM);
    // SQUARE_ROOM has max(length, width) = 6 vs ROOM = 5
    expect(z2).toBeGreaterThan(z1);
  });

  it("all presets produce different camera positions for a given room", () => {
    const positions = CAMERA_PRESETS.map((p) =>
      p.getPosition(ROOM).join(","),
    );
    const unique = new Set(positions);
    expect(unique.size).toBe(4);
  });
});

describe("getPresetByName", () => {
  it("returns preset by name", () => {
    expect(getPresetByName("plan")?.name).toBe("plan");
    expect(getPresetByName("front")?.name).toBe("front");
    expect(getPresetByName("side")?.name).toBe("side");
    expect(getPresetByName("isometric")?.name).toBe("isometric");
  });

  it("returns undefined for unknown name", () => {
    expect(getPresetByName("unknown")).toBeUndefined();
  });
});

// ── EBATT-597 Sprint 4: Front elevation ─────────────────────────────────────

// JSON widens literal unions (component_type, review_status): cast once here.
const ROWS = fixture as unknown as PowerComponentInput[];
const SUBRACK = "eltek-flatpack2-shelf-1u-4pos";
/** Private copy of the G1 slots in scene-invariants.test.ts (test helpers are not exported). */
const G1_SLOTS: RackSlot[] = [
  { startRu: 12, ruHeight: 1, componentId: "generic-meter-panel-1u", componentType: "meter_panel", label: "generic-meter-panel-1u", quantity: 1 },
  { startRu: 10, ruHeight: 2, componentId: "generic-mccb-panel-2u-125a", componentType: "mccb_panel", label: "generic-mccb-panel-2u-125a", quantity: 1 },
  { startRu: 9, ruHeight: 1, componentId: SUBRACK, componentType: "subrack", label: SUBRACK, quantity: 1, modulesFitted: 4 },
];
const ROOM_ANALYSIS: RoomAnalysis = {
  aspectRatio: 1.33, totalArea: 48, usableArea: 40, recommendedArrangement: "LINEAR", maxBatteryCount: 20,
};

/** Private copy of scene-invariants.test.ts's equipmentScene. `rotated` swaps the candidate's
 *  effective width/depth so the bridge turns the rack a quarter (equipment-scene-bridge.ts). */
function equipmentScene(profileId: string, rotated = false): SceneData {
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
    effectiveRackWidth: rotated ? 0.45 : 0.6, effectiveRackDepth: rotated ? 0.6 : 0.45, violations: [], isValid: true,
  }, { length: 8, width: 6, height: 3 }, elevation, profile, ROWS, ROOM_ANALYSIS);
}

/** The scene's equipment rack, narrowed (throws rather than `!`, so a bridge change fails loudly). */
function rackOf(s: SceneData): Extract<PositionedUnit, { kind: "equipmentRack" }> {
  const u = s.cabinets[0];
  if (u?.kind !== "equipmentRack") throw new Error("expected an equipment rack scene");
  return u;
}

function focusOf(b: SceneBounds): SceneFocus {
  if (!b.focus) throw new Error("expected a focus");
  return b.focus;
}

const WALL = equipmentScene("wall-12u-600");
const WALL_BOUNDS = sceneBoundsFor(WALL);
const WALL_H = rackOf(WALL).elevation.heightM;

describe("Front elevation (EBATT-597 Sprint 4)", () => {
  it("should return the room by identity and the five presets for a scene with no equipment rack", () => {
    const s = buildSceneGoldens()["cabinet-charger-clone"].scene;
    const b = sceneBoundsFor(s);
    expect(b).toBe(s.room);
    expect("focus" in b).toBe(false);
    expect(presetsFor(s.room)).toBe(CAMERA_PRESETS);
    expect(presetsFor(null)).toBe(CAMERA_PRESETS);
    expect(CAMERA_PRESETS).toHaveLength(5);
  });

  it("should centre the wall rack focus on its mounted body and list seven presets", () => {
    const { plinthM, heightM, widthM } = rackOf(WALL).elevation;
    expect(plinthM).toBeCloseTo(1.3, 9);
    expect(heightM).toBeCloseTo(0.5834, 4);
    const f = focusOf(WALL_BOUNDS);
    expect(f.center[1]).toBeCloseTo(plinthM + heightM / 2, 9);
    expect(widthM).toBe(0.6);
    expect(f.widthM).toBe(0.6);
    expect(f.heightM).toBe(heightM);
    expect(f.depthM).toBe(rackOf(WALL).elevation.depthM);
    const list = presetsFor(WALL_BOUNDS);
    expect(list).toHaveLength(7);
    expect(list.at(-2)).toBe(FRONT_ELEVATION_PRESET);
    expect(list.at(-1)).toBe(RACK_3D_PRESET);
  });

  it("should put the camera square-on to the rack front at rotation 0 and pi/2", () => {
    expect(rackOf(WALL).rotation).toBe(0);
    const f = focusOf(WALL_BOUNDS);
    const [px, py, pz] = FRONT_ELEVATION_PRESET.getPosition(WALL_BOUNDS);
    expect(px).toBeCloseTo(f.center[0], 9);
    expect(py).toBeCloseTo(f.center[1], 9);
    expect(pz).toBeGreaterThan(f.center[2]);
    expect(FRONT_ELEVATION_PRESET.getTarget(WALL_BOUNDS)).toEqual(f.center);

    const turned = equipmentScene("wall-12u-600", true);
    expect(rackOf(turned).rotation).toBe(Math.PI / 2);
    const tb = sceneBoundsFor(turned);
    const tf = focusOf(tb);
    const [qx, , qz] = FRONT_ELEVATION_PRESET.getPosition(tb);
    expect(qx).toBeGreaterThan(tf.center[0]);
    expect(qz).toBeCloseTo(tf.center[2], 9);

    const front = getPresetByName("front") as CameraPreset;
    expect(FRONT_ELEVATION_PRESET.getPosition(ROOM)).toEqual(front.getPosition(ROOM));
    expect(FRONT_ELEVATION_PRESET.getTarget(ROOM)).toEqual(front.getTarget(ROOM));
  });

  it("should frame the rack at x1.1 only for Front elevation with a focus", () => {
    expect(elevationFrame(FRONT_ELEVATION_PRESET, WALL_BOUNDS)).toEqual({ width: 0.6, height: WALL_H, padding: 1.1 });
    expect(elevationFrame(FRONT_ELEVATION_PRESET, ROOM)).toBeNull();
    for (const p of CAMERA_PRESETS) expect(elevationFrame(p, WALL_BOUNDS)).toBeNull();
  });

  it("should fill about 91 % of an 800 px high viewport with the wall rack", () => {
    const zoom = Math.min(1280 / (0.6 * 1.1), 800 / (WALL_H * 1.1));
    expect(zoom).toBe(800 / (WALL_H * 1.1));
    expect((WALL_H * zoom) / 800).toBeCloseTo(1 / 1.1, 6);
  });

  it("should resolve front-elevation by name and leave plan unchanged", () => {
    expect(getPresetByName(FRONT_ELEVATION)).toBe(FRONT_ELEVATION_PRESET);
    expect(getPresetByName("plan")).toBe(CAMERA_PRESETS[0]);
  });

  it.each([
    ["wall-12u-600", false], ["wall-12u-600", true], ["floor-24u-600", false], ["floor-24u-600", true],
  ] as const)("should pass every invariant, Front elevation included, for %s (rotated %s)", (id, rotated) => {
    const s = equipmentScene(id, rotated);
    expect(rackOf(s).rotation).toBe(rotated ? Math.PI / 2 : 0);
    expect(presetsFor(sceneBoundsFor(s)).some((p) => p.name === FRONT_ELEVATION)).toBe(true);
    expect(viewVolumeFailures(s)).toEqual([]);
    expect(checkSceneInvariants(s, { count: 1 })).toEqual([]);
  });

  it("should flag a Front elevation that misses the rack", () => {
    const MSG = "rack-0 outside the front-elevation view volume";
    const noMount: CameraPreset = {
      ...FRONT_ELEVATION_PRESET, getTarget: (b) => [focusOf(b).center[0], 0, focusOf(b).center[2]],
    };
    expect(viewVolumeFailures(WALL, [noMount])).toContain(MSG);

    const short = structuredClone(WALL);
    rackOf(short).elevation.heightM = 0.3;
    expect(viewVolumeFailures(short)).toContain(MSG);

    const floor = equipmentScene("floor-24u-600", true);
    expect(rackOf(floor).rotation).toBe(Math.PI / 2);
    const sideways: CameraPreset = {
      ...FRONT_ELEVATION_PRESET,
      getTarget: (b) => {
        const { center: [x, y, z], rotation: r } = focusOf(b);
        return [x + 0.5 * Math.cos(r), y, z - 0.5 * Math.sin(r)];
      },
    };
    expect(viewVolumeFailures(floor, [FRONT_ELEVATION_PRESET])).toEqual([]);
    expect(viewVolumeFailures(floor, [sideways])).toEqual([MSG]);
  });

  it("should source-pin apply-preset's elevation frame and ORTHO_PADDING", () => {
    const src = readFileSync(resolve(process.cwd(), "src/lib/3d/apply-preset.ts"), "utf8");
    expect(src).toContain("elevationFrame(preset, bounds)");
    expect(src).toContain("const ORTHO_PADDING = 1.3;");
  });
});

// ── EBATT-609 Sprint 1: Rack 3D ─────────────────────────────────────────────

const DEG = Math.PI / 180;
const RACK3D_PROFILES = ["wall-12u-600", "floor-42u-800"] as const;
const RACK3D_CASES = RACK3D_PROFILES.flatMap((id) =>
  [false, true].flatMap((rotated) => [1.6, 1.0, 0.75].map((aspect) => [id, rotated, aspect] as const)));

/** World-space bbox corners, built independently of rack3dPose: rack-local offsets turned about +Y. */
function rackCorners(f: SceneFocus): Vector3[] {
  const out: Vector3[] = [];
  for (const lx of [-1, 1]) for (const ly of [-1, 1]) for (const lz of [-1, 1]) {
    const local = new Vector3((lx * f.widthM) / 2, (ly * f.heightM) / 2, (lz * f.depthM) / 2);
    out.push(local.applyAxisAngle(new Vector3(0, 1, 0), f.rotation).add(new Vector3(...f.center)));
  }
  return out;
}

/** NDC of every corner, seen by a real three camera at rack3dPose (fov 50). */
function projectRack(f: SceneFocus, aspect: number): Vector3[] {
  const pose = rack3dPose(f, 50, aspect);
  const camera = new PerspectiveCamera(50, aspect, 0.01, 100);
  camera.position.set(...pose.position);
  camera.lookAt(...pose.target);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  return rackCorners(f).map((c) => c.project(camera));
}

function rackFocus(id: string, rotated: boolean): SceneFocus {
  return focusOf(sceneBoundsFor(equipmentScene(id, rotated)));
}

describe("Rack 3D preset (EBATT-609)", () => {
  it("should offer Rack 3D after Front elevation only with a rack, and resolve it by name (case 1)", () => {
    expect(presetsFor(ROOM)).toBe(CAMERA_PRESETS);
    expect(presetsFor(WALL_BOUNDS).slice(-2)).toEqual([FRONT_ELEVATION_PRESET, RACK_3D_PRESET]);
    expect(getPresetByName(RACK_3D)).toBe(RACK_3D_PRESET);
    expect(RACK_3D_PRESET.orthographic).toBe(false);
    expect(RACK_3D_PRESET.label).toBe("Rack 3D");
    expect(RACK_3D_PRESET.getPosition(WALL_BOUNDS)).toEqual(rack3dPose(focusOf(WALL_BOUNDS), 50, 1.6).position);
    expect(RACK_3D_PRESET.getTarget(WALL_BOUNDS)).toEqual(focusOf(WALL_BOUNDS).center);
  });

  it("should carry the rack depth in the focus (case 2)", () => {
    expect(focusOf(WALL_BOUNDS).depthM).toBe(0.45);
    const floor = equipmentScene("floor-42u-800");
    expect(focusOf(sceneBoundsFor(floor)).depthM).toBe(rackOf(floor).elevation.depthM);
    expect(focusOf(sceneBoundsFor(floor)).depthM).toBe(0.7);
  });

  it("should look from 20 degrees up and 35 degrees toward the viewer's left of the front (case 3)", () => {
    const [x, y, z] = rack3dDirection(0);
    expect(y).toBeCloseTo(Math.sin(20 * DEG), 12);
    expect(x).toBeLessThan(0);
    expect(z).toBeGreaterThan(0);
    expect(Math.atan2(-x, z)).toBeCloseTo(35 * DEG, 12);

    const r = Math.PI / 2;
    const [qx, , qz] = rack3dDirection(r);
    expect(qx * -Math.cos(r) + qz * Math.sin(r)).toBeGreaterThan(0);
    expect(Math.acos(qx / Math.hypot(qx, qz))).toBeCloseTo(35 * DEG, 12);
  });

  it.each(RACK3D_CASES)("should fit all 8 corners tightly inside the x1.15 frame for %s (rotated %s, aspect %d) (cases 4, 5)",
    (id, rotated, aspect) => {
      const f = rackFocus(id, rotated);
      expect(f.rotation).toBe(rotated ? Math.PI / 2 : 0);
      const ndc = projectRack(f, aspect);
      for (const p of ndc) {
        expect(Math.abs(p.x)).toBeLessThanOrEqual(1 / RACK_3D_MARGIN + 1e-9);
        expect(Math.abs(p.y)).toBeLessThanOrEqual(1 / RACK_3D_MARGIN + 1e-9);
        expect(p.z).toBeGreaterThan(-1);
        expect(p.z).toBeLessThan(1);
      }
      expect(Math.max(...ndc.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))))).toBeCloseTo(1 / RACK_3D_MARGIN, 6);
      const { position, target } = rack3dPose(f, 50, aspect);
      const dist = Math.hypot(...position.map((v, i) => v - target[i]));
      expect(dist).toBeGreaterThanOrEqual(0.4);
      expect(dist).toBeLessThanOrEqual(15);
    });

  it.each([
    ["wall-12u-600", false, 0.728], ["floor-42u-800", false, 0.852], ["floor-42u-800", true, 0.852],
  ] as const)("should give %s (rotated %s) a %d share of a 1280 x 800 frame (case 6)", (id, rotated, share) => {
    const ys = projectRack(rackFocus(id, rotated), 1.6).map((p) => p.y);
    const got = (Math.max(...ys) - Math.min(...ys)) / 2;
    expect(got).toBeGreaterThanOrEqual(0.6);
    expect(Math.abs(got - share)).toBeLessThanOrEqual(0.005);
  });

  it("should be exactly the isometric pose without a focus (case 7)", () => {
    const iso = getPresetByName("isometric") as CameraPreset;
    expect(RACK_3D_PRESET.getPosition(ROOM)).toEqual(iso.getPosition(ROOM));
    expect(RACK_3D_PRESET.getTarget(ROOM)).toEqual(iso.getTarget(ROOM));
  });
});

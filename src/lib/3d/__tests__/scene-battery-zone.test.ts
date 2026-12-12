import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { batteryZoneFromScene, holdsBatteries } from "../scene-battery-zone";
import { applyOverridesToScene, footprintOf } from "../placement-overrides";
import { wallPortToWorld, wallOutwardNormal } from "../vent-port-geometry";
import { calculateConcentrationZones } from "../../h2-visualization/zone-calculator";
import type { EquipmentRackSceneData, EquipmentRackSceneSummary, PositionedUnit, SceneData } from "../scene-types";
import type { BatteryZone } from "../../h2-visualization/types";
import { h2VisualizationInputSchema } from "../../h2-visualization/schemas";

/** The committed goldens (the scene-invariants.test.ts read pattern), so the literals below are pinned to these
 *  bytes. Every expected zone was derived by hand from each unit's footprint edges, `x = position.x ∓ w/2 + L/2`
 *  and `y = W/2 − (position.z ± d/2)` (EBATT-779), on the 8 × 6 m rooms — never by calling the function under
 *  test. Re-derive the same way if the goldens change. */
const G = JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/scene-goldens.json", import.meta.url)), "utf8")) as Record<
  string, { scene: SceneData }
>;
const envelope = (): SceneData => structuredClone(G["cabinet-charger-envelope"].scene);

const mm = (v: number): number => Math.round(v * 1000) / 1000;
/** Revert fixture: the pre-EBATT-779 zone was this one mirrored in y (y_old = W − y − depth). */
const toPre779 = (z: BatteryZone, W: number): BatteryZone => ({ ...z, y: mm(W - z.y - z.depth) });

/** cabinet-charger-envelope's rack-1 alone (1.0 × 0.6, 14 batteries). */
function oneCabinet(): SceneData {
  const scene = envelope();
  scene.cabinets = scene.cabinets.filter((u) => u.rackId === "rack-1");
  return scene;
}

/** dc's rack-0 (1.8 × 0.6 at x −1.6, z −1.7) re-kinded as the scene's only equipmentRack. */
function equipmentScene(summary?: { count: number }): SceneData {
  const scene = structuredClone(G.dc.scene);
  const unit = { ...scene.cabinets[0], kind: "equipmentRack", elevation: {} as EquipmentRackSceneData } as Record<string, unknown>;
  delete unit.role;
  scene.cabinets = [unit as unknown as PositionedUnit];
  // holdsBatteries reads only batteriesInCabinet.count, so the rest of the summary is left out.
  if (summary) scene.equipmentRack = { batteriesInCabinet: summary } as unknown as EquipmentRackSceneSummary;
  return scene;
}

describe("batteryZoneFromScene (#1534)", () => {
  it("should put a battery against the north wall, beside a north outlet, at the north edge (y near W)", () => {
    const scene = oneCabinet();
    scene.cabinets[0].position = { x: 0, y: 0, z: -3 + 0.3 };
    const outlet = { id: "p1", wall: "north", offset: 4, type: "outlet" } as const;
    expect(wallPortToWorld(outlet, scene.room).z).toBe(-3);
    const zone = batteryZoneFromScene(scene)!;
    expect(Math.abs(zone.y + zone.depth - 6)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(zone.y - 5.4)).toBeLessThanOrEqual(0.001);
    const result = calculateConcentrationZones({
      room: scene.room,
      batteryZone: zone,
      ventilationPorts: [outlet],
      hydrogenProductionRate: 0.5,
      airChangesPerHour: 1,
    });
    expect(result.grid.cells.length).toBeGreaterThan(0);
  });

  it.each(["north", "south", "east", "west"] as const)(
    "should centre the zone inside the drawn footprint on each of the four walls (%s)",
    (wall) => {
      const scene = oneCabinet();
      const { length: L, width: W } = scene.room;
      const unit = scene.cabinets[0];
      const p = wallPortToWorld({ id: "p", wall, offset: 1, type: "outlet" }, scene.room);
      const n = wallOutwardNormal(wall);
      const fp = footprintOf(unit);
      const half = (n.z !== 0 ? fp.depth : fp.width) / 2;
      unit.position = { x: p.x - n.x * half, y: 0, z: p.z - n.z * half };
      const zone = batteryZoneFromScene(scene)!;
      const dx = zone.x + zone.width / 2 - L / 2 - unit.position.x;
      const dz = W / 2 - (zone.y + zone.depth / 2) - unit.position.z;
      expect.soft(Math.abs(dx), `${wall}: zone centre x off the footprint`).toBeLessThanOrEqual(fp.width / 2);
      expect.soft(Math.abs(dz), `${wall}: zone centre z off the footprint`).toBeLessThanOrEqual(fp.depth / 2);
      const touched = { north: zone.y + zone.depth - W, south: zone.y, east: zone.x + zone.width - L, west: zone.x }[wall];
      expect.soft(Math.abs(touched), `${wall}: touched edge not on the calculator wall`).toBeLessThanOrEqual(0.001);
    },
  );

  it("should exclude a charger drawn with no batteries (cabinet-charger-envelope)", () => {
    const scene = envelope();
    expect(holdsBatteries(scene.cabinets[0], scene)).toBe(false);
    expect(batteryZoneFromScene(scene)).toEqual({ x: 3, y: 4.4, width: 4, depth: 0.6 });
  });

  it("should include a charger clone drawn with batteries (cabinet-charger-clone)", () => {
    expect(batteryZoneFromScene(G["cabinet-charger-clone"].scene)).toEqual({ x: 1.5, y: 4.4, width: 5.5, depth: 0.6 });
  });

  it("should cover only the DC battery enclosure, not the charger enclosure (dc)", () => {
    expect(batteryZoneFromScene(G.dc.scene)).toEqual({ x: 3.3, y: 4.4, width: 1.2, depth: 0.6 });
  });

  it("should union the four open racks (rack)", () => {
    expect(batteryZoneFromScene(G.rack.scene)).toEqual({ x: 2.6, y: 2.64, width: 5.04, depth: 2.36 });
  });

  it("should follow a drag applied with applyOverridesToScene, and be unchanged without one", () => {
    const scene = envelope();
    const rackId = scene.cabinets.at(-1)!.rackId;
    const moved = applyOverridesToScene(scene, { [rackId]: { x: 7.5, y: 4.0 } }, 48);
    expect(batteryZoneFromScene(moved)).toEqual({ x: 3, y: 1.7, width: 5, depth: 3.3 });
    expect(batteryZoneFromScene(scene)).toEqual({ x: 3, y: 4.4, width: 4, depth: 0.6 });
  });

  it("should round a south back-to-wall corner at y = 0.10 to exactly 0.1, which the h2-zones schema accepts", () => {
    const scene = envelope();
    for (const u of scene.cabinets) u.position.z = 3 - 0.1 - 0.3;
    const zone = batteryZoneFromScene(scene)!;
    expect(zone.y).toBe(0.1);
    expect(zone.y).toBeGreaterThanOrEqual(0);
    const parsed = h2VisualizationInputSchema.safeParse({
      room: { length: 8, width: 6, height: 3 },
      batteryZone: zone,
      ventilationPorts: [{ id: "p1", wall: "north", offset: 1, type: "outlet" }],
      hydrogenProductionRate: 0.01,
      airChangesPerHour: 1,
    });
    expect(parsed.success).toBe(true);
  });

  it("should be today's zone mirrored in y and nothing else", () => {
    const rotated = structuredClone(G.dc.scene);
    rotated.cabinets[1].rotation = Math.PI / 2;
    const envelopeScene = envelope();
    const moved = applyOverridesToScene(envelopeScene, { [envelopeScene.cabinets.at(-1)!.rackId]: { x: 7.5, y: 4.0 } }, 48);
    const cases: [SceneData, BatteryZone][] = [
      [envelopeScene, { x: 3, y: 1, width: 4, depth: 0.6 }],
      [G["cabinet-charger-clone"].scene, { x: 1.5, y: 1, width: 5.5, depth: 0.6 }],
      [G.dc.scene, { x: 3.3, y: 1, width: 1.2, depth: 0.6 }],
      [G.rack.scene, { x: 2.6, y: 1, width: 5.04, depth: 2.36 }],
      [rotated, { x: 3.6, y: 0.7, width: 0.6, depth: 1.2 }],
      [equipmentScene({ count: 8 }), { x: 1.5, y: 1, width: 1.8, depth: 0.6 }],
      [moved, { x: 3, y: 1, width: 5, depth: 3.3 }],
    ];
    for (const [scene, pre779] of cases) expect(toPre779(batteryZoneFromScene(scene)!, scene.room.width)).toEqual(pre779);
    const rounding = envelope();
    for (const u of rounding.cabinets) u.position.z = 0.1 + 0.3 - 3;
    expect(toPre779(batteryZoneFromScene(rounding)!, rounding.room.width).y).toBe(0.1);
  });

  it("should keep a cabinet flush against the north wall inside the room", () => {
    const scene = oneCabinet();
    scene.cabinets[0].position.z = -2.7;
    const zone = batteryZoneFromScene(scene)!;
    expect(zone.y + zone.depth).toBeLessThanOrEqual(6);
    const parsed = h2VisualizationInputSchema.safeParse({
      room: scene.room,
      batteryZone: zone,
      ventilationPorts: [{ id: "p1", wall: "north", offset: 1, type: "outlet" }],
      hydrogenProductionRate: 0.01,
      airChangesPerHour: 1,
    });
    expect(parsed.success).toBe(true);
    // The h2-zones route's room-bound check (route.ts): the zone's far edges stay inside the room.
    expect(zone.x + zone.width <= 8 && zone.y + zone.depth <= 6).toBe(true);
  });

  it("should return null for an equipment rack with no in-cabinet batteries", () => {
    expect(batteryZoneFromScene(equipmentScene({ count: 0 }))).toBeNull();
  });

  it("should cover an equipment rack holding in-cabinet batteries", () => {
    expect(batteryZoneFromScene(equipmentScene({ count: 8 }))).toEqual({ x: 1.5, y: 4.4, width: 1.8, depth: 0.6 });
  });

  it("should return null for an equipment rack when the scene has no equipmentRack summary", () => {
    expect(batteryZoneFromScene(equipmentScene())).toBeNull();
  });

  it("should return null for a scene with no cabinets", () => {
    expect(batteryZoneFromScene({ ...envelope(), cabinets: [] })).toBeNull();
  });

  it("should use the quarter-turned footprint of a rotated unit", () => {
    const scene = structuredClone(G.dc.scene);
    scene.cabinets[1].rotation = Math.PI / 2;
    expect(batteryZoneFromScene(scene)).toEqual({ x: 3.6, y: 4.1, width: 0.6, depth: 1.2 });
  });
});

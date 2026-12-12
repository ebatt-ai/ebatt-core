/**
 * EBATT-602 Sprint 2: slot bodies at catalogue depth in BOTH quality modes, the sub-rack tray and
 * fitted module solids (D1), the over-deep post flag (D2) and the palette body tint. Pure geometry:
 * no component is rendered, so no react / QualityModeContext mock is needed.
 */
import { describe, it, expect } from "vitest";
import {
  EMPTY_MODULE_COLOR, EQUIPMENT_FRAME_COLOR, EQUIPMENT_NON_COMPLIANT_COLOR, EQUIPMENT_PALETTE, EQUIPMENT_SCENE,
  bodyTint, equipmentRackMeshes, overDeepSlots, type EquipmentMesh,
} from "@/lib/3d/equipment-rack-geometry";
import { equipmentRackSceneData } from "@/lib/3d/equipment-scene-bridge";
import type { EquipmentRackSceneData } from "@/lib/3d/scene-types";
import { P, ROWS, WALL_SLOTS, makeElevation, meshes, byKey, mustKey, wallEl } from "./equipment-rack-fixtures";

const S = EQUIPMENT_SCENE;
const MODULE_DEPTH_M = 0.327; // test-flatpack2-24-1000 depth_mm
const SHELF_DEPTH_M = 0.35; // test-shelf-agnostic-1u-6pos depth_mm
const FITTED = 5;

/** The wall fixture with the derived module passed: shelf at RU 11, 5 of 6 fitted, module depth 0.327. */
const withModules = equipmentRackSceneData(
  makeElevation("wall-12u-600", WALL_SLOTS, 10), P("wall-12u-600"), ROWS, "test-flatpack2-24-1000",
);
const withShelf = (el: EquipmentRackSceneData, patch: Partial<EquipmentRackSceneData["slots"][number]>): EquipmentRackSceneData =>
  ({ ...el, slots: [{ ...el.slots[1], ...patch }] });
const moduleBodies = (list: EquipmentMesh[]): EquipmentMesh[] => list.filter((m) => m.key.startsWith("module-body-"));
const posts = (list: EquipmentMesh[]): string[] => [0, 1, 2, 3].map((i) => mustKey(list, `post-${i}`).color);
const channels = (hex: string): number[] => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

describe("equipment-rack depth (EBATT-602 Sprint 2)", () => {
  it("should draw one module solid per fitted module, under its face, at the catalogue module depth", () => {
    const list = meshes(withModules);
    expect(moduleBodies(list).map((m) => m.key)).toEqual(
      Array.from({ length: FITTED }, (_, i) => `module-body-11-${i}`),
    );
    for (let i = 0; i < FITTED; i++) {
      const solid = mustKey(list, `module-body-11-${i}`);
      const face = mustKey(list, `module-11-${i}`);
      expect(solid.size[2]).toBeCloseTo(MODULE_DEPTH_M, 9);
      expect(solid.size.slice(0, 2)).toEqual(face.size.slice(0, 2));
      expect(solid.position.slice(0, 2)).toEqual(face.position.slice(0, 2));
      expect(solid.position[2] + solid.size[2] / 2).toBeCloseTo(withModules.depthM / 2, 9);
      expect([solid.family, solid.color]).toEqual(["equipmentBody", bodyTint(EQUIPMENT_PALETTE.rectifier_module)]);
    }
    expect(byKey(list, "module-body-11-5")).toBeUndefined();
    expect(mustKey(list, "module-11-5").color).toBe(EMPTY_MODULE_COLOR);
  });

  it("should size module solids from moduleDepthM (the Flatpack S 217 mm pin)", () => {
    const solids = moduleBodies(meshes(withShelf(withModules, { moduleDepthM: 0.217 })));
    expect(solids).toHaveLength(FITTED);
    for (const m of solids) expect(m.size[2]).toBeCloseTo(0.217, 9);
  });

  it("should draw a known-module-depth sub-rack as an open tray whose cheeks clear every module solid", () => {
    const list = meshes(withModules);
    const floor = mustKey(list, "body-11");
    expect(floor.size[1]).toBe(S.CHASSIS_WALL_M);
    expect(floor.size[2]).toBeCloseTo(SHELF_DEPTH_M, 9);
    for (const key of ["cheek-11--1", "cheek-11-1"]) {
      const cheek = mustKey(list, key);
      expect(cheek.size[2]).toBeCloseTo(SHELF_DEPTH_M, 9);
      expect(cheek.position[2] + cheek.size[2] / 2).toBeCloseTo(withModules.depthM / 2, 9);
      expect(cheek.family).toBe("equipmentBody");
    }
    const cheekInner = S.BODY_WIDTH_M / 2 - S.CHASSIS_WALL_M;
    for (const m of moduleBodies(list)) expect(Math.abs(m.position[0]) + m.size[0] / 2).toBeLessThan(cheekInner);
  });

  it("should keep a solid body and draw no module solids or cheeks when the module depth is unknown", () => {
    expect(wallEl.slots[1].moduleDepthM).toBeUndefined();
    const list = meshes(wallEl);
    expect(mustKey(list, "body-11").size[1]).toBeCloseTo(S.RU_M - S.FACEPLATE_GAP_M, 9);
    expect(list.some((m) => m.key.startsWith("module-body-"))).toBe(false);
    expect(list.some((m) => m.key.startsWith("cheek-"))).toBe(false);
  });

  it("should draw an over-deep body at full depth and turn every post non-compliant even when compliant", () => {
    const deepBody = withShelf(wallEl, { depthM: 0.6 });
    expect(overDeepSlots(deepBody)).toEqual([11]);
    const list = equipmentRackMeshes(deepBody, { compliant: true });
    expect(mustKey(list, "body-11").size[2]).toBeCloseTo(0.6, 9);
    expect(posts(list)).toEqual(Array(4).fill(EQUIPMENT_NON_COMPLIANT_COLOR));

    const deepModules = withShelf(withModules, { moduleDepthM: 0.5 });
    expect(overDeepSlots(deepModules)).toEqual([11]);
    const moduleList = equipmentRackMeshes(deepModules, { compliant: true });
    for (const m of moduleBodies(moduleList)) expect(m.size[2]).toBeCloseTo(0.5, 9);
    expect(posts(moduleList)).toEqual(Array(4).fill(EQUIPMENT_NON_COMPLIANT_COLOR));

    for (const el of [wallEl, withModules]) {
      expect(overDeepSlots(el)).toEqual([]);
      expect(posts(meshes(el))).toEqual(Array(4).fill(EQUIPMENT_FRAME_COLOR));
    }
  });

  it("should darken every palette colour channel-wise and have no quality-mode option", () => {
    expect(bodyTint("#2563eb")).toBe("#163b8d");
    for (const color of Object.values(EQUIPMENT_PALETTE)) {
      const tint = bodyTint(color);
      expect(tint).toMatch(/^#[0-9a-f]{6}$/);
      expect(tint).not.toBe(color);
      const [base, dark] = [channels(color), channels(tint)];
      dark.forEach((c, i) => expect(c).toBeLessThanOrEqual(base[i]));
    }
    // @ts-expect-error EBATT-602: the presentation gate is gone; tsc fails if it comes back.
    expect(equipmentRackMeshes(withModules, { compliant: true, presentation: true }).length).toBeGreaterThan(0);
  });
});

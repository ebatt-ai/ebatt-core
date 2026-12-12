/**
 * EBATT-613: the equipment cabinet's enclosure panels. Translucent side panels, a rear panel on floor
 * profiles and a bottom plate on the wall profile, between the posts and inside w × h × d; the front open.
 */
import { describe, it, expect } from "vitest";
import EquipmentRack from "../canvas/EquipmentRack";
import Block from "../canvas/Block";
import {
  ENCLOSURE_PANEL_OPACITY, ENCLOSURE_PANEL_RENDER_ORDER, EQUIPMENT_FRAME_COLOR, EQUIPMENT_NON_COMPLIANT_COLOR,
  EQUIPMENT_RACK_GROUP_ORDER, EQUIPMENT_SCENE, batteryTierMeshes, ruBaseM, type EquipmentMesh,
} from "@/lib/3d/equipment-rack-geometry";
import { equipmentRackSceneData } from "@/lib/3d/equipment-scene-bridge";
import type { EquipmentRackSceneData } from "@/lib/3d/scene-types";
import {
  EPS, G1_SLOTS, P, ROWS, WALL_SLOTS, equipmentUnit, floorEl, kids, makeElevation, meshes, mustKey, wallEl, type El,
} from "./equipment-rack-fixtures";

const S = EQUIPMENT_SCENE;
const T = S.PANEL_THICKNESS_M;
const floor42El = equipmentRackSceneData(makeElevation("floor-42u-800", G1_SLOTS, 38), P("floor-42u-800"), ROWS);
const ALL: EquipmentRackSceneData[] = [wallEl, floorEl, floor42El];
const panels = (list: EquipmentMesh[]): EquipmentMesh[] => list.filter((m) => m.key.startsWith("panel-"));
type Box = { min: [number, number, number]; max: [number, number, number] };
const box = (m: EquipmentMesh): Box => ({
  min: m.position.map((p, i) => p - m.size[i] / 2) as Box["min"],
  max: m.position.map((p, i) => p + m.size[i] / 2) as Box["max"],
});
const union = (list: EquipmentMesh[]): Box => list.map(box).reduce((a, b) => ({
  min: a.min.map((v, i) => Math.min(v, b.min[i])) as Box["min"], max: a.max.map((v, i) => Math.max(v, b.max[i])) as Box["max"],
}));
const overlap = (a0: number, a1: number, b0: number, b1: number): number => Math.min(a1, b1) - Math.max(a0, b0);
const closeTo = (actual: number[], expected: number[]): void => expected.forEach((v, i) => expect(actual[i]).toBeCloseTo(v, 9));
const PANEL_MATERIAL = { opacity: ENCLOSURE_PANEL_OPACITY, depthWrite: false, renderOrder: ENCLOSURE_PANEL_RENDER_ORDER };
const thinnestAxis = (m: EquipmentMesh): number => m.size.indexOf(Math.min(...m.size));

describe("EBATT-613 equipment cabinet enclosure panels", () => {
  it("should give the wall profile two side panels and a bottom plate, and no rear panel", () => {
    const { widthM: w, depthM: d, heightM: h } = wallEl;
    const list = meshes(wallEl);
    expect(panels(list).map((m) => m.key)).toEqual(["panel-side--1", "panel-side-1", "panel-bottom"]);
    const bottom = mustKey(list, "panel-bottom");
    closeTo(bottom.size, [w - 2 * T, T, d - S.BACK_PLATE_M]);
    closeTo(bottom.position, [0, T / 2, S.BACK_PLATE_M / 2]);
    for (const sx of [-1, 1]) {
      const side = mustKey(list, `panel-side-${sx}`);
      closeTo(side.size, [T, h - S.TOP_PLATE_M, d - 2 * S.POST_SECTION_M]);
      closeTo(side.position, [sx * (w / 2 - T / 2), (h - S.TOP_PLATE_M) / 2, 0]);
    }
    mustKey(list, "back-plate");
  });

  it("should give floor profiles two side panels and a rear panel, and no bottom plate", () => {
    for (const el of [floorEl, floor42El]) {
      const { widthM: w, depthM: d, heightM: h, plinthM } = el;
      const list = meshes(el);
      expect(ruBaseM(el)).toBe(plinthM);
      expect(panels(list).map((m) => m.key)).toEqual(["panel-side--1", "panel-side-1", "panel-rear"]);
      const rear = mustKey(list, "panel-rear");
      closeTo(rear.size, [w - 2 * S.POST_SECTION_M, h - plinthM - S.TOP_PLATE_M, T]);
      expect(rear.position[2]).toBeCloseTo(-d / 2 + T / 2, 9);
      for (const b of [-1, 1].map((sx) => box(mustKey(list, `panel-side-${sx}`)))) closeTo([b.min[1], b.max[1]], [plinthM, h - S.TOP_PLATE_M]);
      mustKey(list, "plinth");
    }
  });

  it("should keep every panel inside the envelope and leave the rack AABB unchanged", () => {
    for (const el of ALL) {
      const { widthM: w, depthM: d, heightM: h } = el;
      const [lo, hi] = [[-w / 2, 0, -d / 2], [w / 2, h, d / 2]];
      const list = meshes(el);
      for (const b of panels(list).map(box)) {
        for (const i of [0, 1, 2]) expect(b.min[i] >= lo[i] - EPS && b.max[i] <= hi[i] + EPS, `axis ${i}`).toBe(true);
      }
      const [withPanels, without] = [union(list), union(list.filter((m) => !m.key.startsWith("panel-")))];
      closeTo([...withPanels.min, ...withPanels.max], [...without.min, ...without.max]);
    }
  });

  it("should never let a side or rear panel share volume with a post, and abut the wall bottom plate", () => {
    for (const el of ALL) {
      const list = meshes(el);
      const posts = list.filter((m) => m.key.startsWith("post-")).map(box);
      expect(posts).toHaveLength(4);
      for (const p of panels(list).filter((m) => m.key !== "panel-bottom")) {
        const b = box(p);
        for (const q of posts) {
          const apart = overlap(b.min[0], b.max[0], q.min[0], q.max[0]) <= EPS || overlap(b.min[2], b.max[2], q.min[2], q.max[2]) <= EPS;
          expect(apart, `${p.key} vs post`).toBe(true);
        }
      }
    }
    const bottom = box(mustKey(meshes(wallEl), "panel-bottom"));
    closeTo([bottom.max[1], bottom.min[2], bottom.max[0]], [T, -wallEl.depthM / 2 + S.BACK_PLATE_M, wallEl.widthM / 2 - T]);
  });

  it("should leave the front open: no front panel, no door, and no panel covering a faceplate", () => {
    for (const el of ALL) {
      const d = el.depthM;
      const list = meshes(el);
      for (const p of panels(list)) {
        expect(thinnestAxis(p) === 2 && p.position[2] > 0, p.key).toBe(false);
        expect(box(p).max[2]).toBeLessThanOrEqual(d / 2 + EPS);
      }
      for (const m of list) expect(m.key).not.toMatch(/door|front/);
      const faceplates = list.filter((m) => m.key.startsWith("faceplate-"));
      expect(faceplates.length).toBeGreaterThan(0);
      for (const f of faceplates) expect(box(f).min[2]).toBeGreaterThanOrEqual(d / 2 - EPS);
    }
  });

  it("should draw panels translucent frame grey, depth-write free and last, whether compliant or not", () => {
    expect(ENCLOSURE_PANEL_OPACITY).toBeLessThan(1);
    expect(ENCLOSURE_PANEL_RENDER_ORDER).toBeGreaterThan(0);
    for (const el of ALL) {
      for (const compliant of [true, false]) {
        const list = meshes(el, compliant);
        expect(panels(list)).toHaveLength(3);
        for (const p of panels(list)) {
          expect(p).toMatchObject({ family: "equipmentFrame", color: EQUIPMENT_FRAME_COLOR, ...PANEL_MATERIAL });
        }
        for (const m of list.filter((x) => !x.key.startsWith("panel-"))) expect("depthWrite" in m || "renderOrder" in m, m.key).toBe(false);
        const posts = list.filter((m) => m.key.startsWith("post-")).map((m) => m.color);
        if (!compliant) expect(posts).toEqual(Array(4).fill(EQUIPMENT_NON_COMPLIANT_COLOR));
      }
    }
  });

  it("should coexist with the EBATT-606 battery tiers without cutting a shelf or block", () => {
    const tiered: EquipmentRackSceneData = {
      ...floor42El,
      batteryTiers: { batteryM: { width: 0.173, height: 0.22, depth: 0.33 }, shelfThicknessM: 0.02, tierPitchM: 0.3,
        gapM: 0.01, blocksAcross: 2, perTier: [2, 2] },
    };
    const { widthM: w, depthM: d } = tiered;
    const list = meshes(tiered);
    const tiers = batteryTierMeshes(tiered);
    expect(tiers.length).toBeGreaterThan(0);
    expect(list.slice(-tiers.length)).toEqual(tiers);
    const keys = list.map((m) => m.key);
    expect(keys.slice(keys.indexOf("rail-1") + 1, keys.indexOf("rail-1") + 4)).toEqual(["panel-side--1", "panel-side-1", "panel-rear"]);
    expect(panels(list)).toHaveLength(3);
    for (const b of tiers.map(box)) {
      expect(Math.max(Math.abs(b.min[0]), Math.abs(b.max[0]))).toBeLessThanOrEqual(w / 2 - T + EPS);
      expect(b.min[2]).toBeGreaterThanOrEqual(-d / 2 + T - EPS);
    }
  });

  it.each([
    ["wall-12u-600", WALL_SLOTS, "panel-bottom"],
    ["floor-24u-600", G1_SLOTS, "panel-rear"],
  ] as const)("should order the %s rack group first and pass the panel material to its Blocks", (profileId, slots, last) => {
    expect(EQUIPMENT_RACK_GROUP_ORDER).toBeLessThan(0);
    const el = EquipmentRack({ cabinet: equipmentUnit(profileId, slots) }) as El;
    expect(el.props.renderOrder).toBe(EQUIPMENT_RACK_GROUP_ORDER);
    const blocks = kids(el).filter((c) => c.type === Block);
    const keyOf = (c: El): string => String(c.key).replace(/^.*\$/, "");
    const panelBlocks = blocks.filter((c) => keyOf(c).startsWith("panel-"));
    expect(panelBlocks.map(keyOf)).toEqual(["panel-side--1", "panel-side-1", last]);
    for (const b of panelBlocks) {
      expect(b.props.renderOrder).toBe(ENCLOSURE_PANEL_RENDER_ORDER);
      expect(b.props.materialProps).toEqual({ color: EQUIPMENT_FRAME_COLOR, transparent: true, opacity: ENCLOSURE_PANEL_OPACITY, depthWrite: false });
    }
    for (const b of blocks.filter((c) => !keyOf(c).startsWith("panel-"))) {
      expect(b.props.renderOrder, keyOf(b)).toBe(0);
      expect("depthWrite" in (b.props.materialProps as Record<string, unknown>), keyOf(b)).toBe(false);
    }
  });
});

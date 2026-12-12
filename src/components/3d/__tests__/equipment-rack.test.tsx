import { describe, it, expect, vi, beforeEach } from "vitest";
import { Children, isValidElement, type ReactElement } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// EBATT-602 dropped EquipmentRack's useQualityMode read (mock kept for the both-modes test); annotations use useRef/useEffect.
vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useRef: <T,>(initial: T | null = null) => ({ current: initial }),
    useEffect: (): void => undefined, // no-op for unit tests
  };
});
const harness = vi.hoisted(() => ({ mode: "engineering" }));
vi.mock("../canvas/QualityModeContext", () => ({ useQualityMode: () => harness.mode }));

import { Html } from "@react-three/drei";
import EquipmentRack from "../canvas/EquipmentRack";
import Block from "../canvas/Block";
import DimensionAnnotation from "../annotations/DimensionAnnotation";
import SpatialCabinet, { NON_COMPLIANT_COLOR } from "../canvas/SpatialCabinet";
import {
  EMPTY_MODULE_COLOR, bodyTint, EQUIPMENT_FRAME_COLOR, EQUIPMENT_NON_COMPLIANT_COLOR, EQUIPMENT_PALETTE,
  EQUIPMENT_RACK_TAG, EQUIPMENT_SCENE, FREE_RU_COLOR, INVERTER_SPACE_OPACITY, equipmentRackMeshes, faceplateZ,
  freeRuMarkers, freeRuRuns, ruBaseM, type EquipmentMesh,
} from "@/lib/3d/equipment-rack-geometry";
import { slotLabelLayout } from "@/lib/3d/scene-labels";
import type { EquipmentRackSceneData } from "@/lib/3d/scene-types";
import {
  EPS, G1_SLOTS, WALL_SLOTS, byKey, equipmentUnit, floorEl, kids, meshes, mustKey, wallEl, ySpan, type El,
} from "./equipment-rack-fixtures";

const RU = EQUIPMENT_SCENE.RU_M;

beforeEach(() => {
  harness.mode = "engineering";
});

describe("equipment-rack geometry (EBATT-597 Sprint 1, PRD v2 §4.4 meshes 1–6)", () => {
  it("should draw a wall rack with a back plate spanning heightM and no plinth", () => {
    const list = meshes(wallEl);
    expect(byKey(list, "plinth")).toBeUndefined();
    const back = mustKey(list, "back-plate");
    expect(back.size).toEqual([wallEl.widthM, wallEl.heightM, 0.01]);
    expect(back.position[1]).toBeCloseTo(wallEl.heightM / 2, 9);
    expect(back.position[2]).toBeCloseTo(-wallEl.depthM / 2 + 0.005, 9);
  });

  it("should draw a floor rack with a plinth block and rails starting on top of it", () => {
    const list = meshes(floorEl);
    expect(byKey(list, "back-plate")).toBeUndefined();
    const plinth = mustKey(list, "plinth");
    expect(plinth.size).toEqual([floorEl.widthM, floorEl.plinthM, floorEl.depthM]);
    expect(plinth.position[1]).toBeCloseTo(floorEl.plinthM / 2, 9);
    for (const key of ["rail--1", "rail-1"]) expect(ySpan(mustKey(list, key))[0]).toBeCloseTo(floorEl.plinthM, 9);
  });

  it("should place four full-height posts, the top plate and the 19-inch rails in the frame family", () => {
    for (const el of [wallEl, floorEl]) {
      const list = meshes(el);
      const [px, pz] = [el.widthM / 2 - 0.025, el.depthM / 2 - 0.025];
      const posts = [0, 1, 2, 3].map((i) => mustKey(list, `post-${i}`));
      for (const p of posts) {
        expect(p.size[1]).toBeCloseTo(el.heightM, 9);
        expect(Math.abs(p.position[0])).toBeCloseTo(px, 9);
        expect(Math.abs(p.position[2])).toBeCloseTo(pz, 9);
      }
      expect(new Set(posts.map((p) => `${Math.sign(p.position[0])},${Math.sign(p.position[2])}`)).size).toBe(4);
      expect(mustKey(list, "top-plate").position[1]).toBeCloseTo(el.heightM - 0.01, 9);
      for (const [key, sx] of [["rail--1", -1], ["rail-1", 1]] as const) {
        const rail = mustKey(list, key);
        expect(rail.position[0]).toBeCloseTo(sx * 0.2415, 9);
        expect(rail.position[2] + rail.size[2] / 2).toBeCloseTo(el.depthM / 2, 9);
      }
      const frame = list.filter((m) => !/^(faceplate|module|body|cheek|panel)-/.test(m.key));
      expect(frame).toHaveLength(8);
      for (const m of frame) expect(m.family).toBe("equipmentFrame");
    }
  });

  it("should draw one class-coloured faceplate per slot at its RU span", () => {
    const wall = meshes(wallEl);
    const floor = meshes(floorEl);
    expect(wall.filter((m) => m.key.startsWith("faceplate-"))).toHaveLength(WALL_SLOTS.length);
    expect(floor.filter((m) => m.key.startsWith("faceplate-"))).toHaveLength(G1_SLOTS.length);
    const wallTop = mustKey(wall, "faceplate-12");
    expect(wallTop.position[1]).toBeCloseTo(11.5 * RU, 9);
    expect(wallTop.size[1]).toBeCloseTo(RU - 0.002, 9);
    expect(wallTop.color).toBe(EQUIPMENT_PALETTE.dc_distribution);
    const mccb = mustKey(floor, "faceplate-10");
    expect(mccb.position[1]).toBeCloseTo(0.1 + 10 * RU, 9);
    expect(mccb.size[1]).toBeCloseTo(2 * RU - 0.002, 9);
    expect(mccb.color).toBe(EQUIPMENT_PALETTE.mccb_panel);
    for (const m of [...wall, ...floor].filter((x) => x.key.startsWith("faceplate-"))) {
      expect(m.family).toBe("faceplate");
      expect(m.opacity).toBeUndefined();
    }
    // No fixture row is inverter_space; the layout is pure over the scene data, so relabel a slot.
    const inverterEl: EquipmentRackSceneData = { ...wallEl, slots: [{ ...wallEl.slots[0], componentType: "inverter_space" }] };
    const inv = mustKey(meshes(inverterEl), "faceplate-12");
    expect(inv.opacity).toBe(INVERTER_SPACE_OPACITY);
    expect(inv.opacity).toBe(0.5);
    expect(inv.color).toBe(EQUIPMENT_PALETTE.inverter_space);
  });

  it("should draw one face per sub-rack position, fitted first, inside the rails and proud of the faceplate", () => {
    const wall = meshes(wallEl);
    const faces = wall.filter((m) => m.key.startsWith("module-11-"));
    expect(faces.map((m) => m.color)).toEqual([...Array(5).fill("#2563eb"), "#0f172a"]);
    expect(EMPTY_MODULE_COLOR).toBe("#0f172a");
    const plateZ = mustKey(wall, "faceplate-11").position[2];
    for (const m of faces) {
      expect(Math.abs(m.position[0]) + m.size[0] / 2).toBeLessThanOrEqual(0.2415 + EPS);
      expect(m.position[2]).toBeGreaterThan(plateZ);
      expect(m.family).toBe("faceplate");
    }
    expect(wall.filter((m) => m.key.startsWith("module-12-"))).toHaveLength(0);
    const g1Faces = meshes(floorEl).filter((m) => m.key.startsWith("module-9-"));
    expect(g1Faces).toHaveLength(4);
    for (const m of g1Faces) expect(m.size[0]).toBeCloseTo(0.106, 9);
  });

  it("should colour only the four posts non-compliant red and keep every other mesh colour", () => {
    for (const el of [wallEl, floorEl]) {
      const ok = meshes(el, true);
      const bad = meshes(el, false);
      expect(bad.map((m) => m.key)).toEqual(ok.map((m) => m.key));
      for (const m of bad) {
        const expected = m.key.startsWith("post-") ? "#7f1d1d" : mustKey(ok, m.key).color;
        expect(m.color).toBe(expected);
      }
      for (const i of [0, 1, 2, 3]) expect(mustKey(ok, `post-${i}`).color).toBe(EQUIPMENT_FRAME_COLOR);
    }
  });

  it("should keep slot meshes inside the RU zone, faceplates non-overlapping and every mesh inside heightM", () => {
    for (const el of [wallEl, floorEl]) {
      const list = meshes(el);
      const [lo, hi] = [ruBaseM(el), ruBaseM(el) + el.usableRu * RU];
      for (const m of list.filter((x) => x.key.startsWith("faceplate-") || x.key.startsWith("module-"))) {
        const [y0, y1] = ySpan(m);
        expect(y0).toBeGreaterThanOrEqual(lo - EPS);
        expect(y1).toBeLessThanOrEqual(hi + EPS);
      }
      const plates = list.filter((x) => x.key.startsWith("faceplate-")).map(ySpan).sort((a, b) => a[0] - b[0]);
      for (let i = 1; i < plates.length; i++) expect(plates[i][0]).toBeGreaterThanOrEqual(plates[i - 1][1]);
      for (const m of list) {
        const [y0, y1] = ySpan(m);
        expect(y0).toBeGreaterThanOrEqual(-EPS);
        expect(y1).toBeLessThanOrEqual(el.heightM + EPS);
      }
      expect(faceplateZ(el)).toBeCloseTo(el.depthM / 2 + 0.01, 9);
    }
  });
});

describe("EquipmentRack renderer (EBATT-597 Sprint 1)", () => {
  it("should return a named, tagged group at the unit pose with one Block per mesh", () => {
    for (const [profileId, slots] of [["wall-12u-600", WALL_SLOTS], ["floor-24u-600", G1_SLOTS]] as const) {
      const unit = equipmentUnit(profileId, slots);
      const el = EquipmentRack({ cabinet: unit }) as ReactElement<Record<string, unknown>>;
      expect(el.type).toBe("group");
      expect(el.props.name).toBe(unit.rackId);
      expect((el.props.userData as { isSpatialCabinet: boolean }).isSpatialCabinet).toBe(true);
      expect(el.props.position).toEqual([unit.position.x, unit.position.y, unit.position.z]);
      expect(el.props.rotation).toEqual([0, unit.rotation, 0]);
      if (unit.elevation.wallMounted) expect(unit.position.y).toBe(unit.elevation.plinthM);
      const children = kids(el);
      // Sprint 2: the always-on EQ-1 tag is the one non-Block child; every Block assertion still runs.
      const blocks = children.filter((c) => c.type === Block);
      const others = children.filter((c) => c.type !== Block);
      expect(others).toHaveLength(1);
      expect(others[0].type).toBe(Html);
      const expected = equipmentRackMeshes(unit.elevation, { compliant: unit.isCompliant });
      expect(blocks).toHaveLength(expected.length);
      blocks.forEach((child, i) => {
        expect(child.type).toBe(Block);
        expect(child.props.size).toEqual(expected[i].size);
        expect(child.props.position).toEqual(expected[i].position);
        expect(child.props.family).toBe(expected[i].family);
        expect((child.props.materialProps as { color: string }).color).toBe(expected[i].color);
      });
      expect(new Set(children.map((c) => c.key)).size).toBe(children.length);
    }
  });

  it("should pass opacity through as a transparent, depth-writing material only for inverter-space faceplates", () => {
    const unit = equipmentUnit("wall-12u-600", WALL_SLOTS);
    const inverter = { ...unit, elevation: { ...unit.elevation, slots: [{ ...unit.elevation.slots[0], componentType: "inverter_space" as const }] } };
    const el = EquipmentRack({ cabinet: inverter }) as ReactElement<{ children: React.ReactNode }>;
    const blocks = (Children.toArray(el.props.children).filter(isValidElement) as ReactElement<
      { materialProps: Record<string, unknown> }
    >[]).filter((c) => c.type === Block);
    const transparent = blocks.filter((b) => b.props.materialProps.opacity !== undefined && b.props.materialProps.depthWrite === undefined);
    expect(transparent).toHaveLength(1);
    expect(transparent[0].props.materialProps).toEqual({ color: EQUIPMENT_PALETTE.inverter_space, transparent: true, opacity: 0.5 });
  });

  it("should mirror SpatialCabinet's non-compliant colour exactly (parity pin)", () => {
    expect(EQUIPMENT_NON_COMPLIANT_COLOR).toBe(NON_COMPLIANT_COLOR);
  });
});

describe("EquipmentRack Sprint 2 (meshes 7–11, dispatch)", () => {
  const bodies = (list: EquipmentMesh[]): EquipmentMesh[] => list.filter((m) => m.key.startsWith("body-"));
  // Children.toArray prefixes keys (".0:$post-0"); strip back to the mesh key.
  const blockKeys = (el: El): string[] => kids(el).filter((c) => c.type === Block).map((c) => String(c.key).replace(/^.*\$/, ""));
  const annotationsOf = (el: El): El | undefined => kids(el).find((c) => c.type !== Block && c.type !== Html);
  const mustAnn = (el: El): El => annotationsOf(el) ?? (() => { throw new Error("no annotations element"); })();
  const invoke = (ann: El): El => (ann.type as (p: Record<string, unknown>) => El)(ann.props);
  const testId = (c: El): unknown => (c.props.children as El).props["data-testid"];
  const text = (c: El): unknown => (c.props.children as El).props.children;

  it("should draw a body per known-depth slot in BOTH quality modes, front face at the rails, in its palette tint (EBATT-602)", () => {
    const list = meshes(floorEl);
    expect(bodies(list).map((m) => m.key)).toEqual(["body-12", "body-10", "body-9"]);
    for (const s of floorEl.slots) {
      const b = mustKey(list, `body-${s.startRu}`);
      expect(b.size[2]).toBeCloseTo(s.depthM as number, 9);
      expect(b.position[2] + b.size[2] / 2).toBeCloseTo(floorEl.depthM / 2, 9);
      expect(b.position[2] - b.size[2] / 2).toBeGreaterThanOrEqual(-floorEl.depthM / 2 - EPS);
      expect([b.family, b.color]).toEqual(["equipmentBody", bodyTint(EQUIPMENT_PALETTE[s.componentType])]);
    }
    expect(byKey(meshes(wallEl), "body-11")).toBeDefined();
    expect(byKey(meshes(wallEl), "body-12")).toBeUndefined(); // test-dist-gaps-1u: depth_mm null
    const unit = equipmentUnit("floor-24u-600", G1_SLOTS);
    for (const mode of ["presentation", "engineering"]) {
      harness.mode = mode;
      expect(blockKeys(EquipmentRack({ cabinet: unit }) as El).filter((k) => k.startsWith("body-"))).toHaveLength(3);
    }
    harness.mode = "engineering";
  });

  it("should split free RU into maximal bottom-up runs that sum to freeRu", () => {
    const sum = (runs: { count: number }[]): number => runs.reduce((a, r) => a + r.count, 0);
    expect(freeRuRuns(wallEl)).toEqual([{ startRu: 1, count: 10 }]);
    expect(sum(freeRuRuns(wallEl))).toBe(wallEl.freeRu);
    const split: EquipmentRackSceneData = { ...wallEl, slots: [wallEl.slots[0], { ...wallEl.slots[0], startRu: 5 }] };
    expect(freeRuRuns(split)).toEqual([{ startRu: 1, count: 4 }, { startRu: 6, count: 6 }]);
    expect(sum(freeRuRuns(split))).toBe(10);
    expect(freeRuRuns(floorEl)).toEqual([{ startRu: 1, count: 8 }, { startRu: 13, count: 12 }]);
    expect(sum(freeRuRuns(floorEl))).toBe(floorEl.freeRu);
  });

  it("should draw translucent family-less free-RU markers only with annotations", () => {
    const [m, ...rest] = freeRuMarkers(wallEl);
    expect(rest).toHaveLength(0);
    expect([m.opacity, m.color, "family" in m]).toEqual([0.15, FREE_RU_COLOR, false]);
    expect(m.size[1]).toBeCloseTo(10 * RU, 9);
    const [y0, y1] = ySpan(m);
    expect([y0 - ruBaseM(wallEl), y1 - ruBaseM(wallEl) - 10 * RU].every((v) => Math.abs(v) < EPS)).toBe(true);
    const unit = equipmentUnit("wall-12u-600", WALL_SLOTS);
    expect(blockKeys(EquipmentRack({ cabinet: unit, showAnnotations: true }) as El)).toContain("free-1");
    expect(blockKeys(EquipmentRack({ cabinet: unit }) as El).some((k) => k.startsWith("free-"))).toBe(false);
  });

  it("should always render the EQ-1 Html tag and slot badges only with annotations, never drei Text", () => {
    const unit = equipmentUnit("floor-24u-600", G1_SLOTS);
    const el = unit.elevation;
    for (const showAnnotations of [false, true]) {
      const tags = kids(EquipmentRack({ cabinet: unit, showAnnotations }) as El).filter((c) => c.type === Html);
      expect(tags).toHaveLength(1);
      expect(tags[0].props.position).toEqual([0, el.heightM + 0.015, 0]);
      expect([testId(tags[0]), text(tags[0]), EQUIPMENT_RACK_TAG]).toEqual(["equipment-rack-tag", EQUIPMENT_RACK_TAG, "EQ-1"]);
    }
    expect(annotationsOf(EquipmentRack({ cabinet: unit }) as El)).toBeUndefined();
    const ann = mustAnn(EquipmentRack({ cabinet: unit, showAnnotations: true }) as El);
    const badges = kids(invoke(ann)).filter((c) => c.type === Html && testId(c) === "equipment-slot-badge");
    expect(badges).toHaveLength(el.slots.length);
    const layout = slotLabelLayout(el);
    el.slots.forEach((_, i) => expect([text(badges[i]), badges[i].props.position]).toEqual([layout[i].text, layout[i].anchor]));
    const src = readFileSync(join(process.cwd(), "src/components/3d/canvas/EquipmentRack.tsx"), "utf8");
    expect(src).not.toMatch(/import\s*\{[^}]*\bText\b[^}]*\}\s*from\s*["']@react-three\/drei/);
    expect(src).not.toMatch(/<Text[\s>]/);
  });

  it("should draw exactly three explicit-dims DimensionAnnotations only with annotations (BUG-FIX-98)", () => {
    const unit = equipmentUnit("wall-12u-600", WALL_SLOTS);
    const el = unit.elevation;
    const ann = mustAnn(EquipmentRack({ cabinet: unit, showAnnotations: true }) as El);
    const dims = kids(invoke(ann)).filter((c) => c.type === DimensionAnnotation);
    expect(dims).toHaveLength(3);
    expect(new Set(dims.map((d) => d.props.dimension))).toEqual(new Set(["width", "depth", "height"]));
    for (const d of dims) for (const k of ["objectCenter", "objectSize"]) expect(d.props[k]).toHaveLength(3);
    const size = (dim: string): number[] => dims.find((d) => d.props.dimension === dim)?.props.objectSize as number[];
    expect([size("width")[0], size("depth")[2], size("height")[1]]).toEqual([el.widthM, el.depthM, el.heightM]);
    expect(kids(EquipmentRack({ cabinet: unit }) as El).some((c) => c.type === DimensionAnnotation)).toBe(false);
    expect(annotationsOf(EquipmentRack({ cabinet: unit }) as El)).toBeUndefined();
  });

  it("should dispatch an equipmentRack unit from SpatialCabinet to EquipmentRack, not a placeholder Block", () => {
    const unit = equipmentUnit("wall-12u-600", WALL_SLOTS);
    const out = SpatialCabinet({ cabinet: unit, showAnnotations: true }) as El;
    expect(out.type).toBe(EquipmentRack);
    expect(out.props).toEqual({ cabinet: unit, showAnnotations: true });
    expect((SpatialCabinet({ cabinet: unit }) as El).props.showAnnotations).toBe(false);
  });
});

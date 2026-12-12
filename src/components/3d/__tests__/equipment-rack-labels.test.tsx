import { describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// EquipmentRackAnnotations uses useRef/useEffect and is invoked here as a plain function.
vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useRef: <T,>(initial: T | null = null) => ({ current: initial }),
    useEffect: (): void => undefined, // no-op for unit tests
  };
});

import { Html } from "@react-three/drei";
import EquipmentRack from "../canvas/EquipmentRack";
import Block from "../canvas/Block";
import { EQUIPMENT_SCENE, faceplateZ, slotSpanM } from "@/lib/3d/equipment-rack-geometry";
import {
  SLOT_LABEL, STUDIO_HTML_Z_INDEX_RANGE, slotLabelLayout, slotLabelText, slotLeaderMeshes,
} from "@/lib/3d/scene-labels";
import type { EquipmentRackSceneData } from "@/lib/3d/scene-types";
import { G1_SLOTS, equipmentUnit, floorEl, kids, wallEl, type El } from "./equipment-rack-fixtures";

// Test-local helpers copied from equipment-rack.test.tsx (Sprint 2 describe block).
const blockKeys = (el: El): string[] => kids(el).filter((c) => c.type === Block).map((c) => String(c.key).replace(/^.*\$/, ""));
const annotationsOf = (el: El): El | undefined => kids(el).find((c) => c.type !== Block && c.type !== Html);
const mustAnn = (el: El): El => annotationsOf(el) ?? (() => { throw new Error("no annotations element"); })();
const invoke = (ann: El): El => (ann.type as (p: Record<string, unknown>) => El)(ann.props);
const testId = (c: El): unknown => (c.props.children as El).props["data-testid"];

const dense: EquipmentRackSceneData = { ...floorEl, slots: [12, 11, 10, 9, 8, 7].map((ru) => ({ ...floorEl.slots[0], startRu: ru })) };
const slotCentre = (el: EquipmentRackSceneData, i: number): number => {
  const { y0, h } = slotSpanM(el, el.slots[i]);
  return y0 + h / 2;
};

describe("slot-label column (EBATT-602 Sprint 3)", () => {
  it("should format the RU prefix and cut names longer than 40 characters", () => {
    const s = { ...floorEl.slots[0], startRu: 11, ruHeight: 1, label: "shelf" };
    expect(slotLabelText(s)).toEqual({ text: "U11 shelf", title: "U11 shelf" });
    expect(slotLabelText({ ...s, startRu: 10, ruHeight: 2 }).text.startsWith("U10–U11 ")).toBe(true);
    const long = "x".repeat(77);
    const cut = slotLabelText({ ...s, label: long });
    const name = cut.text.slice("U11 ".length);
    expect([name.length, name.endsWith("…"), cut.title]).toEqual([40, true, `U11 ${long}`]);
    const forty = "y".repeat(40);
    expect(slotLabelText({ ...s, label: forty }).text).toBe(`U11 ${forty}`);
  });

  it("should place labels right of the rack, in slot order, at least MIN_PITCH_M apart and below the top", () => {
    for (const el of [floorEl, wallEl, dense]) {
      const layout = slotLabelLayout(el);
      expect(layout.map((l) => l.startRu)).toEqual(el.slots.map((s) => s.startRu));
      expect(layout.every((l) => l.anchor[0] > el.widthM / 2)).toBe(true);
      const ys = layout.map((l) => l.anchor[1]).sort((a, b) => a - b);
      for (let k = 1; k < ys.length; k++) expect(ys[k] - ys[k - 1]).toBeGreaterThanOrEqual(SLOT_LABEL.MIN_PITCH_M - 1e-9);
      expect(Math.max(...ys)).toBeLessThanOrEqual(el.heightM);
    }
  });

  it("should leave labels at their slot height with no riser when slots are far enough apart", () => {
    slotLabelLayout(floorEl).forEach((l, i) => {
      expect(l.slotY).toBeCloseTo(slotCentre(floorEl, i), 9);
      expect(l.anchor[1]).toBeCloseTo(l.slotY, 9);
    });
    expect(slotLeaderMeshes(floorEl).some((m) => m.key.endsWith("-riser"))).toBe(false);
  });

  it("should draw dog-leg leaders from the faceplate edge to the column, in front of the faceplates", () => {
    const leaders = slotLeaderMeshes(dense);
    const layout = slotLabelLayout(dense);
    const displaced = layout.filter((l) => Math.abs(l.anchor[1] - l.slotY) > 1e-9);
    expect(displaced.length).toBeGreaterThan(0); // the iff below is not vacuous
    const front = faceplateZ(dense) + EQUIPMENT_SCENE.FACEPLATE_THICKNESS_M / 2;
    for (const l of layout) {
      const seg = (part: string): (typeof leaders)[number] | undefined => leaders.find((m) => m.key === `leader-${l.startRu}-${part}`);
      const stub = seg("stub");
      const run = seg("run");
      if (!stub || !run) throw new Error(`missing leader for RU ${l.startRu}`);
      expect(stub.position[0] - stub.size[0] / 2).toBeCloseTo(EQUIPMENT_SCENE.FACEPLATE_WIDTH_M / 2, 9);
      expect(run.position[0] + run.size[0] / 2).toBeCloseTo(dense.widthM / 2 + SLOT_LABEL.COLUMN_GAP_M, 9);
      expect(seg("riser") !== undefined).toBe(Math.abs(l.anchor[1] - l.slotY) > 1e-9);
    }
    for (const m of leaders) expect(m.position[2] - m.size[2] / 2).toBeGreaterThan(front);
  });

  it("should render one uncentred, truncating label Html per slot and leaders only with annotations", () => {
    const unit = equipmentUnit("floor-24u-600", G1_SLOTS);
    const el = unit.elevation;
    const layout = slotLabelLayout(el);
    const labels = kids(invoke(mustAnn(EquipmentRack({ cabinet: unit, showAnnotations: true }) as El)))
      .filter((c) => c.type === Html && testId(c) === "equipment-slot-badge");
    expect(labels).toHaveLength(el.slots.length);
    labels.forEach((h, i) => {
      const child = (h.props.children as El).props;
      expect([h.props.position, h.props.center, child.title]).toEqual([layout[i].anchor, undefined, layout[i].title]);
      expect(child.className).toContain("truncate");
      expect(child.className).toContain("max-w-[13rem]");
    });
    expect(blockKeys(EquipmentRack({ cabinet: unit, showAnnotations: true }) as El).some((k) => k.startsWith("leader-"))).toBe(true);
    expect(blockKeys(EquipmentRack({ cabinet: unit }) as El).some((k) => k.startsWith("leader-"))).toBe(false);
  });

  it("should keep every studio-canvas Html below the canvas overlays and app modals", () => {
    const src = (p: string): string => readFileSync(join(process.cwd(), p), "utf8");
    expect(STUDIO_HTML_Z_INDEX_RANGE).toEqual([9, 0]);
    expect(STUDIO_HTML_Z_INDEX_RANGE[0]).toBeLessThan(10);
    expect(src("src/components/3d/ViewToolbarOverlay.tsx")).toContain("zIndex: 10");
    expect(STUDIO_HTML_Z_INDEX_RANGE[0]).toBeLessThan(50);
    expect(src("src/components/ui/Modal.tsx")).toMatch(/\bz-50\b/);
    const unit = equipmentUnit("floor-24u-600", G1_SLOTS);
    const out = EquipmentRack({ cabinet: unit, showAnnotations: true }) as El;
    const html = [...kids(out), ...kids(invoke(mustAnn(out)))].filter((c) => c.type === Html);
    expect(html).toHaveLength(1 + unit.elevation.slots.length);
    for (const h of html) expect(h.props.zIndexRange).toBe(STUDIO_HTML_Z_INDEX_RANGE);
    const root = join(process.cwd(), "src/components/3d");
    const files = (readdirSync(root, { recursive: true }) as string[])
      .filter((f) => f.endsWith(".tsx") && !f.split(/[\\/]/).includes("__tests__"));
    const count = (re: RegExp): number => files.reduce((n, f) => n + (readFileSync(join(root, f), "utf8").match(re)?.length ?? 0), 0);
    const htmlCount = count(/<Html[\s>]/g);
    expect(htmlCount).toBeGreaterThanOrEqual(3);
    expect(count(/zIndexRange=\{STUDIO_HTML_Z_INDEX_RANGE\}/g)).toBe(htmlCount);
  });
});

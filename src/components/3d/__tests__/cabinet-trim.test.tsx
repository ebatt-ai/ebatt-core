import { describe, it, expect, vi } from "vitest";
import { Children, isValidElement, type ReactElement } from "react";

// Same harness as cabinet-doors.test.tsx: CabinetTrim's only hook is
// useQualityMode and Cabinet is hook-free, so no react mock is needed. Mock
// the context module with a mutable mode: vitest resolves this "../canvas/…"
// path and the component's "../QualityModeContext" (from details/) to the
// same module.
const harness = vi.hoisted(() => ({ mode: "engineering" }));
vi.mock("../canvas/QualityModeContext", () => ({
  useQualityMode: () => harness.mode,
}));

import { Detailed } from "@react-three/drei/core/Detailed";
import { Instance, Instances } from "@react-three/drei/core/Instances";
import { DETAIL_SCENE } from "@/lib/3d/detail-scene";
import { MATERIAL_PRESETS } from "@/lib/3d/material-presets";
import { data as optimalData } from "@/lib/3d/fixtures/optimal";
import processBatterySystemData from "@/lib/3d/process-battery-system";
import type { BatterySystemData } from "@/lib/3d/battery-system-schema";
import Block from "../canvas/Block";
import Cabinet from "../canvas/Cabinet";
import CabinetDoors from "../canvas/details/CabinetDoors";
import CabinetTrim, { MAX_GRILLE_SLATS } from "../canvas/details/CabinetTrim";

type Vec3 = [number, number, number];
type BlockProps = {
  position: Vec3; size: Vec3; family?: string; materialProps: { color: string };
};

// Meters-domain scene data; plinth/vent fields are set per case AFTER
// processing, i.e. already in meters (donor: cabinet-doors.test.tsx).
const base = processBatterySystemData(optimalData);
function makeData(cabinet: Partial<BatterySystemData["cabinet"]> = {}): BatterySystemData {
  const d = structuredClone(base);
  Object.assign(d.cabinet, cabinet);
  return d;
}

// Recursive element collector (donor: cabinet-doors.test.tsx).
function collectElements(node: React.ReactNode, type: unknown): ReactElement[] {
  const out: ReactElement[] = [];
  for (const child of Children.toArray(node)) {
    if (!isValidElement(child)) continue;
    if (child.type === type) out.push(child);
    out.push(...collectElements((child.props as { children?: React.ReactNode }).children, type));
  }
  return out;
}
const childElements = (el: ReactElement): ReactElement[] =>
  Children.toArray((el.props as { children?: React.ReactNode }).children)
    .filter(isValidElement) as ReactElement[];
// Trim meshes live inside the near LOD level (first Detailed child).
const nearLevel = (el: ReactElement): ReactElement => childElements(el)[0];

describe("CabinetTrim — presentation-gated plinth + vent grille (EBATT-313 Sprint 4)", () => {
  it("case 1: engineering mode returns null (invariance contract)", () => {
    harness.mode = "engineering";
    const data = makeData({ plinth_height: 0.1, top_vent_height: 0.05 });
    expect(CabinetTrim({ data, color: "#111111" })).toBeNull();
  });

  it("case 2: plinth-only renders one inset Block band at the cabinet base", () => {
    harness.mode = "presentation";
    const data = makeData({ plinth_height: 0.1 });
    const { cabinet } = data;
    const el = CabinetTrim({ data, color: "#445566" }) as ReactElement;
    expect(el.type).toBe(Detailed);
    const near = nearLevel(el);
    const blocks = collectElements(near, Block);
    expect(blocks).toHaveLength(1);
    const b = blocks[0].props as BlockProps;
    expect(b.size).toEqual([cabinet.width - 2 * DETAIL_SCENE.PLINTH_INSET_M,
      0.1, cabinet.depth - 2 * DETAIL_SCENE.PLINTH_INSET_M]);
    expect(b.position).toEqual([0, -cabinet.height / 2 + 0.1 / 2,
      -cabinet.wall_thickness / 2]);
    expect(b.family).toBe("cabinetShell");
    expect(b.materialProps).toEqual({ color: DETAIL_SCENE.PLINTH_COLOR });
    expect(collectElements(near, Instances)).toHaveLength(0);
  });

  it("case 3: absent/zero/sub-pitch fields mount nothing (D4: no dead LOD node, no empty Instances)", () => {
    harness.mode = "presentation";
    expect(CabinetTrim({ data: makeData(), color: "#445566" })).toBeNull();
    expect(CabinetTrim({
      data: makeData({ plinth_height: 0, top_vent_height: 0 }),
      color: "#445566",
    })).toBeNull();
    // Sub-pitch band (0.01 < 0.02 pitch) yields zero slats → still null.
    expect(CabinetTrim({
      data: makeData({ top_vent_height: 0.01 }),
      color: "#445566",
    })).toBeNull();
  });

  it("case 4: vent-only renders ONE Instances with slat Instances across the top band", () => {
    harness.mode = "presentation";
    const data = makeData({ top_vent_height: 0.05 });
    const { cabinet, rendering } = data;
    const el = CabinetTrim({ data, color: "#445566" }) as ReactElement;
    const near = nearLevel(el);
    expect(collectElements(near, Block)).toHaveLength(0);
    const instancesEls = collectElements(near, Instances);
    expect(instancesEls).toHaveLength(1);
    expect((instancesEls[0].props as { limit: number }).limit).toBe(2);
    const kids = childElements(instancesEls[0]);
    const geom = kids.find((k) => k.type === "boxGeometry") as ReactElement;
    expect((geom.props as { args: Vec3 }).args).toEqual([
      cabinet.width - 2 * DETAIL_SCENE.PLINTH_INSET_M,
      DETAIL_SCENE.GRILLE_SLAT_H_M, DETAIL_SCENE.GRILLE_SLAT_H_M]);
    const mat = kids.find((k) => k.type === "meshStandardMaterial") as ReactElement;
    expect(mat.props).toEqual({ color: "#445566", ...MATERIAL_PRESETS.cabinetShell });
    const slats = kids.filter((k) => k.type === Instance);
    expect(slats).toHaveLength(2);
    // grilleSlatYs(0.05) = [0.015, 0.035] band-bottom-relative (F-C: IEEE-754
    // dust on the first center → toBeCloseTo).
    const bandBottomY = cabinet.height / 2 - 0.05;
    const slatZ = rendering.cabinet_z_offset + cabinet.wall_thickness / 2 +
      DETAIL_SCENE.GRILLE_PROUD_M;
    [0.015, 0.035].forEach((y, i) => {
      const pos = (slats[i].props as { position: Vec3 }).position;
      expect(pos[0]).toBe(0);
      expect(pos[1]).toBeCloseTo(bandBottomY + y, 10);
      expect(pos[2]).toBeCloseTo(slatZ, 10);
    });
  });

  it("case 5: Detailed frame pins distances [0, TRIM_LOD_DISTANCE_M] and an empty far level", () => {
    harness.mode = "presentation";
    const el = CabinetTrim({
      data: makeData({ plinth_height: 0.1 }), color: "#445566",
    }) as ReactElement;
    expect((el.props as { distances: number[] }).distances).toEqual([0, DETAIL_SCENE.TRIM_LOD_DISTANCE_M]);
    const levels = childElements(el);
    expect(levels).toHaveLength(2);
    expect(levels[1].type).toBe("group");
    expect((levels[1].props as { children?: React.ReactNode }).children).toBeUndefined();
  });

  it("case 6: Cabinet mounts exactly one CabinetTrim (and still one CabinetDoors) with data + color through", () => {
    const data = makeData();
    const tree = Cabinet({ data, color: "#123456" });
    const trims = collectElements(tree, CabinetTrim);
    expect(trims).toHaveLength(1);
    const props = trims[0].props as { data: unknown; color: string };
    expect(props.data).toBe(data);
    expect(props.color).toBe("#123456");
    expect(collectElements(tree, CabinetDoors)).toHaveLength(1);
  });

  it("case 7: D5 clamp bounds slat count at MAX_GRILLE_SLATS for extreme vent heights", () => {
    harness.mode = "presentation";
    // 100 m band → 5000 raw slats at the 0.02 m pitch; the clamp caps both
    // the Instance children and the buffer limit.
    const el = CabinetTrim({
      data: makeData({ top_vent_height: 100 }), color: "#445566",
    }) as ReactElement;
    const instancesEls = collectElements(nearLevel(el), Instances);
    expect(instancesEls).toHaveLength(1);
    expect((instancesEls[0].props as { limit: number }).limit).toBe(MAX_GRILLE_SLATS);
    const slats = childElements(instancesEls[0]).filter((k) => k.type === Instance);
    expect(slats).toHaveLength(MAX_GRILLE_SLATS);
  });
});

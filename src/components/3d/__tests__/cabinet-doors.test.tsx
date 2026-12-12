import { describe, it, expect, vi } from "vitest";
import { Children, isValidElement, type ReactElement } from "react";

// CabinetDoors' only hook is useQualityMode and Cabinet is hook-free, so no
// react mock is needed (simpler than the open-rack donor). Mock the context
// module with a mutable mode: vitest resolves this "../canvas/…" path and the
// component's "../QualityModeContext" (from details/) to the same module.
const harness = vi.hoisted(() => ({ mode: "engineering" }));
vi.mock("../canvas/QualityModeContext", () => ({
  useQualityMode: () => harness.mode,
}));

import { Detailed } from "@react-three/drei/core/Detailed";
import { DETAIL_SCENE } from "@/lib/3d/detail-scene";
import { data as optimalData } from "@/lib/3d/fixtures/optimal";
import processBatterySystemData from "@/lib/3d/process-battery-system";
import type { BatterySystemData } from "@/lib/3d/battery-system-schema";
import Block from "../canvas/Block";
import Cabinet from "../canvas/Cabinet";
import CabinetDoors from "../canvas/details/CabinetDoors";

type Vec3 = [number, number, number];
type GroupProps = { position: Vec3; rotation: Vec3 };
type BlockProps = {
  position: Vec3; size: Vec3; family?: string; materialProps: { color: string };
};

// Meters-domain scene data; door/plinth fields are set per case AFTER
// processing, i.e. already in meters (fixture precedent: open-rack.test.tsx).
const base = processBatterySystemData(optimalData);
function makeData(cabinet: Partial<BatterySystemData["cabinet"]> = {}): BatterySystemData {
  const d = structuredClone(base);
  Object.assign(d.cabinet, cabinet);
  return d;
}

// Recursive element collector (donor: open-rack.test.tsx).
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
// Hinge groups live inside the near LOD level (first Detailed child).
const hingeGroups = (el: ReactElement): ReactElement[] => childElements(childElements(el)[0]);
const groupProps = (g: ReactElement): GroupProps => g.props as GroupProps;
const blocksOf = (g: ReactElement): BlockProps[] =>
  childElements(g).filter((b) => b.type === Block).map((b) => b.props as BlockProps);

describe("CabinetDoors — presentation-gated doors + handles (EBATT-313 Sprint 3)", () => {
  it("case 1: engineering mode returns null (invariance contract)", () => {
    harness.mode = "engineering";
    expect(CabinetDoors({ data: makeData(), color: "#111111" })).toBeNull();
  });

  it("case 2: single_front + plinth renders 1 open leaf with panel + handle", () => {
    harness.mode = "presentation";
    const data = makeData({ door_config: "single_front", plinth_height: 0.1 });
    const { cabinet, rendering } = data;
    const el = CabinetDoors({ data, color: "#445566" }) as ReactElement;
    expect(el.type).toBe(Detailed);
    const groups = hingeGroups(el);
    expect(groups).toHaveLength(1);
    const g = groupProps(groups[0]);
    expect(g.position).toEqual([cabinet.width / 2, 0.1 / 2, rendering.cabinet_z_offset + cabinet.wall_thickness / 2]);
    expect(g.rotation).toEqual([0, DETAIL_SCENE.DOOR_OPEN_ANGLE_RAD, 0]);
    const [panel, handle] = blocksOf(groups[0]);
    expect(panel.position).toEqual([-cabinet.width / 2, 0, 0]);
    expect(panel.size).toEqual([cabinet.width, cabinet.height - 0.1, cabinet.wall_thickness]);
    expect(panel.family).toBe("cabinetShell");
    expect(panel.materialProps).toEqual({ color: "#445566" });
    expect(handle.size).toEqual([DETAIL_SCENE.HANDLE_W_M, DETAIL_SCENE.HANDLE_H_M, DETAIL_SCENE.HANDLE_D_M]);
    expect(handle.materialProps).toEqual({ color: DETAIL_SCENE.PLINTH_COLOR });
    // 2×HANDLE_W_M in from the free edge (−width), on the outer +Z face.
    expect(handle.position[0]).toBeCloseTo(-cabinet.width + 2 * DETAIL_SCENE.HANDLE_W_M, 12);
    expect(handle.position[2]).toBeGreaterThan(0);
  });

  it("case 3: double_front renders 2 half-width leaves hinged at opposite edges, opposite swing", () => {
    harness.mode = "presentation";
    const data = makeData({ door_config: "double_front" });
    const groups = hingeGroups(CabinetDoors({ data, color: "#445566" }) as ReactElement);
    expect(groups).toHaveLength(2);
    const [left, right] = groups.map(groupProps);
    expect(left.position[0]).toBe(-data.cabinet.width / 2);
    expect(right.position[0]).toBe(data.cabinet.width / 2);
    expect(left.rotation[1]).toBe(-DETAIL_SCENE.DOOR_OPEN_ANGLE_RAD);
    expect(right.rotation[1]).toBe(DETAIL_SCENE.DOOR_OPEN_ANGLE_RAD);
    for (const g of groups) expect(blocksOf(g)[0].size[0]).toBeCloseTo(data.cabinet.width / 2, 12);
  });

  it("case 4: front_rear adds a closed rear leaf proud of the back wall; front_access renders null", () => {
    harness.mode = "presentation";
    const data = makeData({ door_config: "front_rear" });
    const { cabinet, rendering } = data;
    const groups = hingeGroups(CabinetDoors({ data, color: "#445566" }) as ReactElement);
    expect(groups).toHaveLength(2);
    const rear = groups.find((g) => groupProps(g).rotation[1] === 0) as ReactElement;
    expect(rear).toBeDefined();
    expect(groupProps(rear).rotation).toEqual([0, 0, 0]);
    expect(groupProps(rear).position[2]).toBeLessThan(-(rendering.cabinet_z_offset + cabinet.wall_thickness));
    // Rear handle sits on the leaf's outer −Z face (D2).
    expect(blocksOf(rear)[1].position[2]).toBeLessThan(0);
    expect(CabinetDoors({ data: makeData({ door_config: "front_access" }), color: "#445566" })).toBeNull();
  });

  it("case 5: Detailed frame pins distances [0, TRIM_LOD_DISTANCE_M] and an empty far level", () => {
    harness.mode = "presentation";
    const el = CabinetDoors({ data: makeData({ door_config: "single_front" }), color: "#445566" }) as ReactElement;
    expect((el.props as { distances: number[] }).distances).toEqual([0, DETAIL_SCENE.TRIM_LOD_DISTANCE_M]);
    const levels = childElements(el);
    expect(levels).toHaveLength(2);
    expect(levels[1].type).toBe("group");
    expect((levels[1].props as { children?: React.ReactNode }).children).toBeUndefined();
  });

  it("case 6: Cabinet mounts exactly one CabinetDoors and passes data + color through", () => {
    const data = makeData();
    const doors = collectElements(Cabinet({ data, color: "#123456" }), CabinetDoors);
    expect(doors).toHaveLength(1);
    const props = doors[0].props as { data: unknown; color: string };
    expect(props.data).toBe(data);
    expect(props.color).toBe("#123456");
  });

  it("case 7: door_config undefined renders a panel set identical to single_front", () => {
    harness.mode = "presentation";
    const sig = (data: BatterySystemData): unknown[] =>
      hingeGroups(CabinetDoors({ data, color: "#445566" }) as ReactElement).map((g) => ({
        ...groupProps(g),
        blocks: blocksOf(g).map((b) => ({ position: b.position, size: b.size })),
      }));
    expect(sig(makeData())).toEqual(sig(makeData({ door_config: "single_front" })));
  });
});

import { describe, it, expect, vi } from "vitest";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";

// EBATT-617 Sprint 2: the overflow battery cabinet's see-through walls. Harness from
// cabinet-drag-controls.test.tsx — stub the hooks so SpatialCabinet() and
// CabinetDragControls() can be called directly and their returned JSX inspected.
vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useRef: <T,>(initial: T | null = null) => ({ current: initial }),
    useEffect: () => {
      /* no-op for unit tests */
    },
    useState: <T,>(init: T) => [
      init,
      () => {
        /* no-op setter for unit tests */
      },
    ],
  };
});

vi.mock("@react-three/fiber", async () => {
  const actual = await vi.importActual<typeof import("@react-three/fiber")>("@react-three/fiber");
  return { ...actual, useThree: () => ({ controls: null }) };
});

import Block from "../canvas/Block";
import Batteries from "../canvas/Batteries";
import Shelves from "../canvas/Shelves";
import Cabinet, {
  SEE_THROUGH_GROUP_ORDER,
  SEE_THROUGH_WALL_ORDER,
  SeeThroughWall,
} from "../canvas/Cabinet";
import SpatialCabinet, { MemoSpatialCabinet } from "../canvas/SpatialCabinet";
import CabinetDragControls from "../canvas/CabinetDragControls";
import { data as optimalData } from "@/lib/3d/fixtures/optimal";
import {
  ENCLOSURE_PANEL_OPACITY,
  ENCLOSURE_PANEL_RENDER_ORDER,
  EQUIPMENT_RACK_GROUP_ORDER,
} from "@/lib/3d/equipment-rack-geometry";
import type { PositionedCabinet, SceneData } from "@/lib/3d/spatial-bridge";

type Props = Record<string, unknown>;
type Vec3 = [number, number, number];

const propsOf = (el: ReactElement): Props => el.props as Props;

/** Direct children of an element (Children.toArray drops the `false` branches). */
function directChildren(el: ReactElement): ReactElement[] {
  return Children.toArray(propsOf(el).children as ReactNode).filter(isValidElement);
}

const ofType = (el: ReactElement, type: unknown): ReactElement[] =>
  directChildren(el).filter((c) => c.type === type);

function renderCabinet(over: Props = {}): ReactElement {
  return Cabinet({ data: optimalData, color: "#1b1b1d", ...over }) as ReactElement;
}

const BATTERY_MODE_TRANSPARENT = [
  { behind: 1 },
  { behind: 1, above: 0.563741348 },
  { behind: 3.3161255788, above: 0.563741348 },
  { above: Math.PI / 9 },
  undefined,
];

function expectVecClose(actual: unknown, expected: unknown): void {
  const a = actual as Vec3;
  const e = expected as Vec3;
  expect(a).toHaveLength(3);
  a.forEach((v, i) => expect(v).toBeCloseTo(e[i], 12));
}

describe("EBATT-617 overflow cabinet see-through walls", () => {
  it.each([{}, { seeThrough: false }])(
    "case 1: battery-mode Cabinet %o is unchanged — five Blocks, no SeeThroughWall, no group renderOrder",
    (over) => {
      const group = renderCabinet(over);
      const blocks = ofType(group, Block);
      expect(blocks).toHaveLength(5);
      expect(ofType(group, SeeThroughWall)).toHaveLength(0);
      expect(blocks.map((b) => propsOf(b).transparent)).toEqual(BATTERY_MODE_TRANSPARENT);
      expect("renderOrder" in propsOf(group)).toBe(false);
      expect("seeThrough" in propsOf(group)).toBe(false);
    },
  );

  it("case 2: seeThrough replaces left/right/top with SeeThroughWalls at the same size/position", () => {
    const opaque = ofType(renderCabinet(), Block);
    const group = renderCabinet({ seeThrough: true, targetBatteryCount: 4 });

    const blocks = ofType(group, Block);
    expect(blocks).toHaveLength(2);
    expect(blocks.map((b) => propsOf(b).transparent)).toEqual([{ behind: 1 }, undefined]);
    expect(propsOf(blocks[0])).toEqual(propsOf(opaque[0]));
    expect(propsOf(blocks[1])).toEqual(propsOf(opaque[4]));

    const walls = ofType(group, SeeThroughWall);
    expect(walls).toHaveLength(3);
    walls.forEach((w, i) => {
      expectVecClose(propsOf(w).size, propsOf(opaque[i + 1]).size);
      expectVecClose(propsOf(w).position, propsOf(opaque[i + 1]).position);
      expect(propsOf(w).color).toBe("#1b1b1d");
    });

    expect(propsOf(group).renderOrder).toBe(SEE_THROUGH_GROUP_ORDER);
    expect(SEE_THROUGH_GROUP_ORDER).toBe(-1);
    expect("seeThrough" in propsOf(group)).toBe(false);
    expect(ofType(group, Shelves)).toHaveLength(1);
    const batteries = ofType(group, Batteries);
    expect(batteries).toHaveLength(1);
    expect(propsOf(batteries[0]).targetBatteryCount).toBe(4);
  });

  it("case 3: SeeThroughWall is a matte, translucent, no-shadow mesh on the EBATT-613 recipe", () => {
    const size: Vec3 = [0.003, 2, 0.7];
    const position: Vec3 = [0.3, 0, 0];
    const mesh = SeeThroughWall({ size, position, color: "#1b1b1d" });
    expect(mesh.type).toBe("mesh");
    const p = propsOf(mesh);
    expect(p.renderOrder).toBe(1);
    expect(p.castShadow).toBe(false);
    expect(p.receiveShadow).toBe(false);
    expect(p.position).toEqual(position);

    const geometry = directChildren(mesh).find((c) => c.type === "boxGeometry");
    expect(geometry && propsOf(geometry).args).toEqual(size);
    const material = directChildren(mesh).find((c) => c.type === "meshStandardMaterial");
    expect(material).toBeDefined();
    expect(propsOf(material as ReactElement)).toMatchObject({
      transparent: true,
      opacity: ENCLOSURE_PANEL_OPACITY,
      depthWrite: false,
      metalness: 0,
      roughness: 1,
      color: "#1b1b1d",
    });
    expect(ENCLOSURE_PANEL_OPACITY).toBe(0.3);
    expect(SEE_THROUGH_GROUP_ORDER).toBe(EQUIPMENT_RACK_GROUP_ORDER);
    expect(SEE_THROUGH_WALL_ORDER).toBe(ENCLOSURE_PANEL_RENDER_ORDER);
  });

  it("case 4: SpatialCabinet forwards seeThrough to Cabinet, default false", () => {
    const unit: PositionedCabinet = {
      rackId: "rack-overflow", kind: "cabinet", position: { x: 0, y: 0, z: 0 }, rotation: 0,
      data: optimalData, isCompliant: true, violations: [], batteryCount: 4,
    };
    const cabinetOf = (el: ReactElement): ReactElement => ofType(el, Cabinet)[0];

    const on = SpatialCabinet({ cabinet: unit, seeThrough: true }) as ReactElement;
    expect(propsOf(cabinetOf(on)).seeThrough).toBe(true);
    const off = SpatialCabinet({ cabinet: unit }) as ReactElement;
    expect(propsOf(cabinetOf(off)).seeThrough).toBe(false);
  });

  describe("case 5: CabinetDragControls identifies the overflow unit", () => {
    const makeUnit = (rackId: string, kind: "cabinet" | "equipmentRack"): PositionedCabinet =>
      ({
        rackId, kind, position: { x: 0, y: 0.15, z: 0 }, rotation: 0,
        data: { cabinet: { width: 0.6, depth: 0.4, height: 2 } } as PositionedCabinet["data"],
        isCompliant: true, violations: [], batteryCount: 4,
        // Elements are only constructed, never invoked: an equipmentRack unit needs no real elevation.
      }) as PositionedCabinet;
    const units = [makeUnit("rack-eq", "equipmentRack"), makeUnit("rack-overflow", "cabinet")];
    const base: SceneData = {
      room: { length: 5, width: 4, height: 3 },
      cabinets: units,
      roomAnalysis: {} as SceneData["roomAnalysis"],
      bestCandidateId: "cand-1",
    };

    function seeThroughByRack(scene: SceneData): Record<string, unknown> {
      const tree = CabinetDragControls({
        scene, systemVoltage: 48, showAnnotations: false, annotatedRackId: null,
      }) as ReactElement;
      const out: Record<string, unknown> = {};
      const walk = (node: ReactNode): void => {
        for (const child of Children.toArray(node)) {
          if (!isValidElement(child)) continue;
          const p = propsOf(child);
          if (child.type === MemoSpatialCabinet) {
            out[(p.cabinet as PositionedCabinet).rackId] = p.seeThrough;
          }
          walk(p.children as ReactNode);
        }
      };
      walk(tree);
      return out;
    }

    it("equipment scene: only the kind \"cabinet\" unit is see-through", () => {
      const scene = { ...base, equipmentRack: {} as SceneData["equipmentRack"] };
      expect(seeThroughByRack(scene)).toEqual({ "rack-eq": false, "rack-overflow": true });
    });

    it("battery scene (no equipmentRack): no unit is see-through", () => {
      expect(seeThroughByRack(base)).toEqual({ "rack-eq": false, "rack-overflow": false });
    });
  });
});

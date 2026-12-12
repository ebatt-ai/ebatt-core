import { describe, it, expect, vi } from "vitest";
import { isValidElement, type ElementType, type ReactElement, type ReactNode } from "react";

// Stage calls useWallPlacement, useLayoutEffect and useMemo. Calling the
// function directly outside a React renderer fails on hook init, so stub the
// React hooks to inert behaviours (useLayoutEffect -> no-op, useMemo -> run the
// factory eagerly) and the wall-placement hook to null. Mirrors the hook-stub
// pattern in spatial-cabinet-annotations.test.tsx:9-18.
vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useLayoutEffect: () => {
      /* no-op for unit tests */
    },
    useMemo: <T,>(factory: () => T) => factory(),
  };
});

vi.mock("@/hooks/useWallPlacement", () => ({
  useWallPlacement: () => null,
}));

import Stage from "../canvas/Stage";
import CabinetDragControls from "../canvas/CabinetDragControls";
import Controls from "../canvas/Controls";
import FrameSpatialScene from "../canvas/FrameSpatialScene";
import MeasureGroup, { type MeasureGroupProps } from "../canvas/MeasureGroup";
import RoomEnvelope from "../canvas/RoomEnvelope";
import WalkthroughControls from "../canvas/WalkthroughControls";
import type { BatterySystemData } from "@/lib/3d/battery-system-schema";
import type { SceneData, PositionedCabinet } from "@/lib/3d/spatial-bridge";
import type { SceneControllerHandle } from "../canvas/SceneController";

// Minimal PositionedCabinet — this suite inspects only the wrapper element's
// props; cabinet.data is never read because the element is not rendered, only
// constructed. Per-unit annotation gating moved to cabinet-drag-controls.test.tsx
// (T15/T15b) when EBATT-309 Sprint 4 moved the cabinet map into the wrapper.
function makeCabinet(rackId: string): PositionedCabinet {
  return {
    rackId,
    kind: "cabinet",
    position: { x: 0, y: 0, z: 0 },
    rotation: 0,
    data: {} as PositionedCabinet["data"],
    isCompliant: true,
    violations: [],
    batteryCount: 4,
  };
}

const sceneData: SceneData = {
  room: { length: 5, width: 4, height: 3 },
  cabinets: [
    makeCabinet("rack-a"),
    makeCabinet("rack-b"),
    makeCabinet("rack-c"),
  ],
  roomAnalysis: {} as SceneData["roomAnalysis"],
  bestCandidateId: "cand-1",
};

const controllerRef = { current: null } as React.RefObject<SceneControllerHandle | null>;

// Recursively collect every element of a given component type from a returned
// JSX tree (EBATT-310 D6: one walker shared across the wrapper suites).
function collectByType(node: ReactNode, type: ElementType): ReactElement[] {
  const found: ReactElement[] = [];
  const walk = (n: ReactNode): void => {
    if (Array.isArray(n)) {
      n.forEach(walk);
      return;
    }
    if (!isValidElement(n)) return;
    if (n.type === type) found.push(n);
    const children = (n.props as { children?: ReactNode }).children;
    if (children !== undefined) walk(children);
  };
  walk(node);
  return found;
}

type WrapperProps = {
  scene: SceneData;
  systemVoltage: number;
  showAnnotations: boolean;
  annotatedRackId: string | null;
  onPlacementCommit?: unknown;
};

function renderStage(
  showAnnotations: boolean,
  extra: Partial<Parameters<typeof Stage>[0]> = {},
): WrapperProps {
  const tree = Stage({
    sceneData,
    controllerRef,
    showAnnotations,
    sectionActive: false,
    ...extra,
  }) as ReactElement;
  const wrappers = collectByType(tree, CabinetDragControls);
  expect(wrappers).toHaveLength(1);
  return wrappers[0].props as WrapperProps;
}

describe("Stage → CabinetDragControls wrapper (§8.A, #224, EBATT-309 Sprint 4)", () => {
  it("renders exactly ONE CabinetDragControls with the scene passed by reference, dark by default (systemVoltage 0, no commit handler)", () => {
    const props = renderStage(true);
    expect(props.scene).toBe(sceneData);
    // Stage's `systemVoltage ?? 0` default — World passes nothing until Sprint 5.
    expect(props.systemVoltage).toBe(0);
    expect(props.onPlacementCommit).toBeUndefined();
  });

  it("showAnnotations=true passes through with the representative annotatedRackId (first battery-role cabinet)", () => {
    const props = renderStage(true);
    expect(props.showAnnotations).toBe(true);
    expect(props.annotatedRackId).toBe("rack-a");
  });

  it("showAnnotations=false passes through (toggle parity)", () => {
    const props = renderStage(false);
    expect(props.showAnnotations).toBe(false);
  });
});

describe("Stage → MeasureGroup wrapper (EBATT-310 Sprint 3)", () => {
  // T11a — spatial mode: one wrapper, inert defaults (dark until Sprint 4),
  // derived rackIds whitelist, and containment of the current spatial fragment.
  it("spatial mode renders exactly ONE MeasureGroup with inert defaults, the derived rackIds Set, and the fragment contained inside it", () => {
    const tree = Stage({
      sceneData,
      controllerRef,
      showAnnotations: true,
      sectionActive: false,
    }) as ReactElement;
    const groups = collectByType(tree, MeasureGroup);
    expect(groups).toHaveLength(1);
    const props = groups[0].props as MeasureGroupProps;
    expect(props.armed).toBe(false);
    expect(props.measurements).toEqual([]);
    expect(props.pendingPoint).toBeNull();
    expect(props.rackIds).toEqual(new Set(["rack-a", "rack-b", "rack-c"]));
    expect(collectByType(groups[0], CabinetDragControls)).toHaveLength(1);
    expect(collectByType(groups[0], RoomEnvelope)).toHaveLength(1);
  });

  // T11b — fixture mode: FR-304 is a room-planning feature; the single-cabinet
  // fixture branch gets no measure wrapper.
  it("fixture mode (no sceneData) renders zero MeasureGroup elements", () => {
    const tree = Stage({
      data: {
        layout: {
          total_system_width: 1,
          total_system_depth: 1,
          total_system_height: 1,
        },
      } as BatterySystemData,
      controllerRef,
      showAnnotations: true,
      sectionActive: false,
    }) as ReactElement;
    expect(collectByType(tree, MeasureGroup)).toHaveLength(0);
  });
});

describe("Stage → WalkthroughControls swap (EBATT-311 Sprint 2)", () => {
  // T12a — active: the unmount-swap (spec §2.3) replaces Controls, and the
  // load-bearing FrameSpatialScene guard holds — entry nulls the preset, and
  // unguarded it would non-null-assert state.controls and fight the spawn pose.
  it("walkthroughActive renders exactly ONE WalkthroughControls (room/cabinets by reference, onExit a function), zero Controls, zero FrameSpatialScene", () => {
    const tree = Stage({
      sceneData,
      controllerRef,
      showAnnotations: true,
      sectionActive: false,
      walkthroughActive: true,
    }) as ReactElement;
    const walkthroughs = collectByType(tree, WalkthroughControls);
    expect(walkthroughs).toHaveLength(1);
    const props = walkthroughs[0].props as {
      room: unknown;
      cabinets: unknown;
      onExit: unknown;
    };
    expect(props.room).toBe(sceneData.room);
    expect(props.cabinets).toBe(sceneData.cabinets);
    expect(typeof props.onExit).toBe("function");
    expect(collectByType(tree, Controls)).toHaveLength(0);
    expect(collectByType(tree, FrameSpatialScene)).toHaveLength(0);
  });

  // T12b — ships-dark pin: with the prop unset the default path constructs
  // exactly today's tree (Controls mounted, FrameSpatialScene gating unchanged).
  it("default construction (prop unset) renders zero WalkthroughControls, exactly one Controls and one FrameSpatialScene", () => {
    const tree = Stage({
      sceneData,
      controllerRef,
      showAnnotations: true,
      sectionActive: false,
    }) as ReactElement;
    expect(collectByType(tree, WalkthroughControls)).toHaveLength(0);
    expect(collectByType(tree, Controls)).toHaveLength(1);
    expect(collectByType(tree, FrameSpatialScene)).toHaveLength(1);
  });
});

// EBATT-314: one module-level sentinel shared by every arbitration case so
// cases 4/5 can pin exact reference identity (toBe) unambiguously.
const commitSentinel = (): void => undefined;

describe("Stage → CabinetDragControls arbitration (EBATT-314)", () => {
  it("measureActive=true suppresses onPlacementCommit (resolved prop undefined)", () => {
    const props = renderStage(true, {
      measureActive: true,
      onPlacementCommit: commitSentinel,
    });
    expect(props.onPlacementCommit).toBeUndefined();
  });

  it("walkthroughActive=true suppresses onPlacementCommit (resolved prop undefined)", () => {
    const props = renderStage(true, {
      walkthroughActive: true,
      onPlacementCommit: commitSentinel,
    });
    expect(props.onPlacementCommit).toBeUndefined();
  });

  it("both modes active at once still suppresses (OR of two truthy values)", () => {
    const props = renderStage(true, {
      measureActive: true,
      walkthroughActive: true,
      onPlacementCommit: commitSentinel,
    });
    expect(props.onPlacementCommit).toBeUndefined();
  });

  it("neither mode active passes the exact callback reference through (default-path regression pin)", () => {
    const props = renderStage(true, { onPlacementCommit: commitSentinel });
    expect(props.onPlacementCommit).toBe(commitSentinel);
  });

  it("measureActive=false explicitly (not absent) still passes through (Boolean(false) coercion guard)", () => {
    const props = renderStage(true, {
      measureActive: false,
      onPlacementCommit: commitSentinel,
    });
    expect(props.onPlacementCommit).toBe(commitSentinel);
  });
});

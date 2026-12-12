import { describe, it, expect, vi } from "vitest";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";

// CabinetDragControls calls useState/useRef/useEffect/useThree. Calling the
// function directly outside a React renderer fails on hook init, so stub the
// hooks to inert behaviours (open-rack.test.tsx harness precedent). useState
// is QUEUE-CONTROLLED: a test seeds `stateQueue` before calling the component
// to render it in a chosen drag state (T16b) — depends on the component
// keeping exactly ONE useState call (constraint commented in the component).
const stateQueue = vi.hoisted(() => [] as unknown[]);

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useRef: <T,>(initial: T | null = null) => ({ current: initial }),
    useEffect: () => {
      /* no-op for unit tests */
    },
    useState: <T,>(init: T) => [
      stateQueue.length ? (stateQueue.shift() as T) : init,
      () => {
        /* no-op setter for unit tests */
      },
    ],
  };
});

// Matches the component's `const { controls } = useThree()` destructuring —
// the real useThree throws outside a <Canvas>.
vi.mock("@react-three/fiber", async () => {
  const actual = await vi.importActual<typeof import("@react-three/fiber")>("@react-three/fiber");
  return { ...actual, useThree: () => ({ controls: null }) };
});

import CabinetDragControls, {
  DRAG_VALID_COLOR,
  DRAG_INVALID_COLOR,
} from "../canvas/CabinetDragControls";
import { MemoSpatialCabinet } from "../canvas/SpatialCabinet";
import type { SceneData, PositionedCabinet } from "@/lib/3d/spatial-bridge";

// Minimal PositionedCabinet (stage-annotation-gating fixture style). Only
// footprintOf reads `data` here (ghost dims); SpatialCabinet elements are
// constructed, never invoked.
function makeCabinet(rackId: string, x: number, z: number): PositionedCabinet {
  return {
    rackId,
    kind: "cabinet",
    position: { x, y: 0.15, z },
    rotation: 0,
    data: { cabinet: { width: 0.6, depth: 0.4, height: 2 } } as PositionedCabinet["data"],
    isCompliant: true,
    violations: [],
    batteryCount: 4,
  };
}

const cabinets = [
  makeCabinet("rack-a", 0, 0), makeCabinet("rack-b", 2, 1), makeCabinet("rack-c", -2, -1),
];

const scene: SceneData = {
  room: { length: 5, width: 4, height: 3 },
  cabinets,
  roomAnalysis: {} as SceneData["roomAnalysis"],
  bestCandidateId: "cand-1",
};

// Recursive element collector (open-rack.test.tsx precedent) — works for both
// component types and R3F intrinsics ("group", "mesh", …) whose type is a string.
function collectElements(node: ReactNode, type: unknown): ReactElement[] {
  const out: ReactElement[] = [];
  for (const child of Children.toArray(node)) {
    if (!isValidElement(child)) continue;
    if (child.type === type) out.push(child);
    const children = (child.props as { children?: ReactNode }).children;
    out.push(...collectElements(children, type));
  }
  return out;
}

type DragSeed = { rackId: string; x: number; z: number; valid: boolean };

function renderControls(opts: {
  onPlacementCommit?: (rackId: string, entry: unknown) => void;
  showAnnotations?: boolean;
  drag?: DragSeed;
}): ReactElement {
  stateQueue.length = 0;
  if (opts.drag) stateQueue.push(opts.drag);
  return CabinetDragControls({
    scene, systemVoltage: 0, showAnnotations: opts.showAnnotations ?? true,
    annotatedRackId: "rack-a", onPlacementCommit: opts.onPlacementCommit,
  }) as ReactElement;
}

const cabinetOf = (el: ReactElement): PositionedCabinet =>
  (el.props as { cabinet: PositionedCabinet }).cabinet;
const materialOf = (mesh: ReactElement): Record<string, unknown> =>
  collectElements(mesh, "meshBasicMaterial")[0].props as Record<string, unknown>;
const geometryArgsOf = (mesh: ReactElement): [number, number] =>
  (collectElements(mesh, "planeGeometry")[0].props as { args: [number, number] }).args;

describe("CabinetDragControls structural contracts (EBATT-309 Sprint 4)", () => {
  it("T15: dark (no onPlacementCommit) — one SpatialCabinet per unit by reference, representative gating intact, no handlers, no meshes", () => {
    const tree = renderControls({});

    const cabs = collectElements(tree, MemoSpatialCabinet);
    expect(cabs).toHaveLength(3);
    expect(cabs.map((c) => cabinetOf(c).rackId)).toEqual(["rack-a", "rack-b", "rack-c"]);
    // Un-dragged units pass through by reference — dark tree === old inline map.
    cabs.forEach((c, i) => expect(cabinetOf(c)).toBe(cabinets[i]));

    const annotated = cabs.filter(
      (c) => (c.props as { showAnnotations: boolean }).showAnnotations === true,
    );
    expect(annotated).toHaveLength(1);
    expect(cabinetOf(annotated[0]).rackId).toBe("rack-a");

    const groups = collectElements(tree, "group");
    expect(groups).toHaveLength(3);
    for (const g of groups) {
      expect((g.props as { onPointerDown?: unknown }).onPointerDown).toBeUndefined();
    }
    expect(collectElements(tree, "mesh")).toHaveLength(0);
  });

  it("T15b: dark, showAnnotations=false — zero annotated units (gating parity, moved from the Stage suite)", () => {
    const tree = renderControls({ showAnnotations: false });
    const annotated = collectElements(tree, MemoSpatialCabinet).filter(
      (c) => (c.props as { showAnnotations: boolean }).showAnnotations === true,
    );
    expect(annotated).toHaveLength(0);
  });

  it("T16: armed (onPlacementCommit present) — every wrapper group carries onPointerDown; still no meshes while not dragging", () => {
    const tree = renderControls({ onPlacementCommit: vi.fn() });
    const groups = collectElements(tree, "group");
    expect(groups).toHaveLength(3);
    for (const g of groups) {
      expect(typeof (g.props as { onPointerDown?: unknown }).onPointerDown).toBe("function");
    }
    expect(collectElements(tree, "mesh")).toHaveLength(0);
  });

  it("T16b: dragging (seeded state, valid=false) — invalid-tinted ghost at the proposal, room-sized pick plane, dragged unit position-substituted", () => {
    const tree = renderControls({
      onPlacementCommit: vi.fn(),
      drag: { rackId: "rack-b", x: 1.05, z: -0.5, valid: false },
    });

    const meshes = collectElements(tree, "mesh");
    expect(meshes).toHaveLength(2);

    // Floor pick plane: room-sized, opacity-0 (NOT visible={false}), carries
    // the move/up handlers.
    const plane = meshes.find((m) => materialOf(m).opacity === 0);
    expect(plane).toBeDefined();
    expect(geometryArgsOf(plane as ReactElement)).toEqual([5, 4]);
    const planeProps = (plane as ReactElement).props as Record<string, unknown>;
    expect(typeof planeProps.onPointerMove).toBe("function");
    expect(typeof planeProps.onPointerUp).toBe("function");

    // Ghost: at the drag proposal, footprint-sized, invalid tint.
    const ghost = meshes.find((m) => materialOf(m).opacity === 0.35);
    expect(ghost).toBeDefined();
    const ghostProps = (ghost as ReactElement).props as Record<string, unknown>;
    expect(ghostProps.position).toEqual([1.05, 0.01, -0.5]);
    expect(geometryArgsOf(ghost as ReactElement)).toEqual([0.6, 0.4]);
    expect(materialOf(ghost as ReactElement).color).toBe(DRAG_INVALID_COLOR);

    // Dragged unit renders position-substituted (y preserved); others by reference.
    const byId = new Map(
      collectElements(tree, MemoSpatialCabinet).map((c) => [cabinetOf(c).rackId, cabinetOf(c)]),
    );
    const draggedB = byId.get("rack-b") as PositionedCabinet;
    expect(draggedB).not.toBe(cabinets[1]);
    expect(draggedB.position).toEqual({ x: 1.05, y: 0.15, z: -0.5 });
    expect(byId.get("rack-a")).toBe(cabinets[0]);
    expect(byId.get("rack-c")).toBe(cabinets[2]);
  });

  it("T16b (valid arm): seeded valid=true tints the ghost DRAG_VALID_COLOR", () => {
    const tree = renderControls({
      onPlacementCommit: vi.fn(),
      drag: { rackId: "rack-b", x: 1.05, z: -0.5, valid: true },
    });
    const ghost = collectElements(tree, "mesh").find((m) => materialOf(m).opacity === 0.35);
    expect(ghost).toBeDefined();
    expect(materialOf(ghost as ReactElement).color).toBe(DRAG_VALID_COLOR);
  });
});

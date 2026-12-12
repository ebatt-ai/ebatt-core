import { describe, it, expect, vi, beforeEach } from "vitest";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import type { ThreeEvent } from "@react-three/fiber";

// EBATT-784: a drag move that snaps to the cell already published does no validation and no
// setDrag, and a setDrag re-renders only the dragged unit. Harness from
// cabinet-drag-controls.test.tsx (direct call, hooks stubbed), with three differences: the
// useState setter is a spy, useRef returns slot i by call order so refs persist across calls
// within one mount, and applyOverridesToScene is wrapped in a spy that returns the real verdict.
const h = vi.hoisted(() => ({
  stateQueue: [] as unknown[],
  setDragSpy: vi.fn(),
  refSlots: [] as { current: unknown }[],
  refIndex: { i: 0 },
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useRef: <T,>(initial: T) => {
      const i = h.refIndex.i++;
      if (!h.refSlots[i]) h.refSlots[i] = { current: initial };
      return h.refSlots[i];
    },
    useEffect: () => {
      /* no-op for unit tests */
    },
    useState: <T,>(init: T) => [h.stateQueue.length ? (h.stateQueue.shift() as T) : init, h.setDragSpy],
  };
});

vi.mock("@react-three/fiber", async () => {
  const actual = await vi.importActual<typeof import("@react-three/fiber")>("@react-three/fiber");
  return { ...actual, useThree: () => ({ controls: null }) };
});

vi.mock("@/lib/3d/placement-overrides", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/3d/placement-overrides")>();
  return { ...actual, applyOverridesToScene: vi.fn(actual.applyOverridesToScene) };
});

import CabinetDragControls from "../canvas/CabinetDragControls";
import SpatialCabinet, { MemoSpatialCabinet } from "../canvas/SpatialCabinet";
import {
  applyOverridesToScene,
  footprintOf,
  snapAndClampRenderPosition,
} from "@/lib/3d/placement-overrides";
import type { SceneData, PositionedCabinet } from "@/lib/3d/spatial-bridge";

const validations = vi.mocked(applyOverridesToScene);

// Fixture of cabinet-drag-controls.test.tsx:46-57 (0.6 × 0.4 × 2 m).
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

const rackA = makeCabinet("rack-a", -1.75, 0);
const rackB = makeCabinet("rack-b", 2.0, 1.5);
const scene: SceneData = {
  room: { length: 6, width: 4, height: 3 },
  cabinets: [rackA, rackB],
  roomAnalysis: {} as SceneData["roomAnalysis"],
  bestCandidateId: "cand-1",
};

type DragSeed = { rackId: string; x: number; z: number; valid: boolean };
const SEED_A: DragSeed = { rackId: "rack-a", x: -1.75, z: 0, valid: true };

function collectElements(node: ReactNode, type: unknown): ReactElement[] {
  const out: ReactElement[] = [];
  for (const child of Children.toArray(node)) {
    if (!isValidElement(child)) continue;
    if (child.type === type) out.push(child);
    out.push(...collectElements((child.props as { children?: ReactNode }).children, type));
  }
  return out;
}

/** A fresh component instance: refs start from their initial values. */
function mount(): void {
  h.refSlots.length = 0;
}

/** One render of the mounted instance, optionally seeded with a drag state. */
function render(opts: {
  drag?: DragSeed;
  armed?: boolean;
  scene?: SceneData;
  systemVoltage?: number;
} = {}): ReactElement {
  h.refIndex.i = 0;
  h.stateQueue.length = 0;
  if (opts.drag) h.stateQueue.push(opts.drag);
  return CabinetDragControls({
    scene: opts.scene ?? scene,
    systemVoltage: opts.systemVoltage ?? 0,
    showAnnotations: false,
    annotatedRackId: null,
    onPlacementCommit: opts.armed ? vi.fn() : undefined,
  }) as ReactElement;
}

type Handler = (e: ThreeEvent<PointerEvent>) => void;
const ev = (x: number, z: number): ThreeEvent<PointerEvent> =>
  ({ point: { x, y: 0, z }, stopPropagation: vi.fn() }) as unknown as ThreeEvent<PointerEvent>;

function floorMoveOf(tree: ReactElement): Handler {
  const plane = collectElements(tree, "mesh").find(
    (m) => (collectElements(m, "meshBasicMaterial")[0].props as { opacity: number }).opacity === 0,
  );
  return ((plane as ReactElement).props as { onPointerMove: Handler }).onPointerMove;
}

function unitElements(tree: ReactElement): ReactElement[] {
  return collectElements(tree, "group").flatMap((g) =>
    Children.toArray((g.props as { children?: ReactNode }).children).filter(isValidElement),
  );
}

const rackIdOf = (unit: ReactElement): string =>
  (unit.props as { cabinet: PositionedCabinet }).cabinet.rackId;

function unitDownOf(tree: ReactElement): Map<string, Handler> {
  return new Map(
    collectElements(tree, "group").map((g) => {
      const unit = Children.toArray((g.props as { children?: ReactNode }).children)[0] as ReactElement;
      return [rackIdOf(unit), (g.props as { onPointerDown: Handler }).onPointerDown];
    }),
  );
}

/** The oracle: consecutive-distinct targets the real snap gives for these points. */
function distinctTargets(points: { x: number; z: number }[]): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  for (const p of points) {
    const t = snapAndClampRenderPosition(p, footprintOf(rackA), scene.room);
    const prev = out[out.length - 1];
    if (!prev || prev.x !== t.x || prev.z !== t.z) out.push(t);
  }
  return out;
}

const SLIDE = Array.from({ length: 100 }, (_, i) => ({ x: -1.75 + 0.035 * (i + 1), z: 0 }));

beforeEach(() => {
  h.setDragSpy.mockClear();
  validations.mockClear();
  mount();
});

describe("CabinetDragControls snap steps (EBATT-784)", () => {
  it("case 1: should publish once per distinct snap cell over 100 moves (at most 70 updates and validations)", () => {
    const move = floorMoveOf(render({ drag: SEED_A }));
    for (const p of SLIDE) move(ev(p.x, p.z));

    const oracle = distinctTargets(SLIDE);
    expect(oracle.length).toBeLessThanOrEqual(70);
    expect(h.setDragSpy).toHaveBeenCalledTimes(oracle.length);
    expect(validations).toHaveBeenCalledTimes(h.setDragSpy.mock.calls.length);
  });

  it("case 2: should publish once for 100 moves inside one 50 mm cell", () => {
    const move = floorMoveOf(render({ drag: SEED_A }));
    for (let i = 0; i < 100; i++) move(ev(i % 2 === 0 ? 0.301 : 0.319, 0));

    expect(h.setDragSpy).toHaveBeenCalledTimes(1);
    const arg = h.setDragSpy.mock.calls[0][0] as DragSeed;
    expect(arg.x).toBeCloseTo(0.3, 9);
    expect(arg.z).toBe(0);
    expect(validations).toHaveBeenCalledTimes(1);
  });

  it("case 3: should carry each step's target and the verdict validated for it", () => {
    const move = floorMoveOf(render({ drag: SEED_A }));
    for (const p of SLIDE) move(ev(p.x, p.z));

    const oracle = distinctTargets(SLIDE);
    oracle.forEach((target, k) => {
      const arg = h.setDragSpy.mock.calls[k][0] as DragSeed;
      const validated = validations.mock.results[k].value as SceneData;
      const unit = validated.cabinets.find((c) => c.rackId === "rack-a") as PositionedCabinet;
      expect(arg.rackId).toBe("rack-a");
      expect(arg.x).toBe(target.x);
      expect(arg.z).toBe(target.z);
      expect(arg.valid).toBe(unit.isCompliant);
    });
  });

  it("case 4: should publish a new pick-up's first move even to the last published cell", () => {
    const tree = render({ drag: SEED_A, armed: true });
    const down = unitDownOf(tree).get("rack-a") as Handler;
    const move = floorMoveOf(tree);

    down(ev(-1.75, 0));
    move(ev(0.3, 0));
    move(ev(0.3, 0));
    down(ev(-1.75, 0));
    move(ev(0.3, 0));

    expect(h.setDragSpy).toHaveBeenCalledTimes(4);
    expect((h.setDragSpy.mock.calls[2][0] as DragSeed).x).toBe(-1.75);
  });

  it("case 5: should keep one pointer-down handler per cabinet object across renders", () => {
    const first = unitDownOf(render({ drag: SEED_A, armed: true }));
    const second = unitDownOf(render({ drag: { ...SEED_A, x: 0.3 }, armed: true }));
    for (const id of ["rack-a", "rack-b"]) {
      expect(typeof first.get(id)).toBe("function");
      expect(second.get(id)).toBe(first.get(id));
    }

    const copied = { ...scene, cabinets: scene.cabinets.map((c) => ({ ...c })) };
    const third = unitDownOf(render({ drag: SEED_A, armed: true, scene: copied }));
    for (const id of ["rack-a", "rack-b"]) expect(third.get(id)).not.toBe(first.get(id));
  });

  it("case 6: should render MemoSpatialCabinet and change only the dragged unit's props between updates", () => {
    const before = unitElements(render({ drag: { ...SEED_A, x: 0.3 }, armed: true }));
    const after = unitElements(render({ drag: { ...SEED_A, x: 0.35 }, armed: true }));

    for (const unit of [...before, ...after]) expect(unit.type).toBe(MemoSpatialCabinet);
    expect((MemoSpatialCabinet as unknown as { type: unknown }).type).toBe(SpatialCabinet);

    const propsOf = (units: ReactElement[], id: string): Record<string, unknown> =>
      (units.find((u) => rackIdOf(u) === id) as ReactElement).props as Record<string, unknown>;
    const bBefore = propsOf(before, "rack-b");
    const bAfter = propsOf(after, "rack-b");
    for (const key of new Set([...Object.keys(bBefore), ...Object.keys(bAfter)])) {
      expect(Object.is(bBefore[key], bAfter[key])).toBe(true);
    }
    expect(propsOf(after, "rack-a").cabinet).not.toBe(propsOf(before, "rack-a").cabinet);
  });

  it("case 7: should not skip a repeated cell after the scene or the voltage changed", () => {
    floorMoveOf(render({ drag: SEED_A }))(ev(0.3, 0));

    const copied = { ...scene };
    floorMoveOf(render({ drag: SEED_A, scene: copied }))(ev(0.3, 0));
    expect(h.setDragSpy).toHaveBeenCalledTimes(2);
    expect(validations).toHaveBeenCalledTimes(2);

    floorMoveOf(render({ drag: SEED_A, scene: copied, systemVoltage: 48 }))(ev(0.3, 0));
    expect(h.setDragSpy).toHaveBeenCalledTimes(3);
    expect(validations).toHaveBeenCalledTimes(3);
  });
});

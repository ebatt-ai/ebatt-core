import { describe, it, expect, vi } from "vitest";
import {
  isValidElement,
  type ElementType,
  type ReactElement,
  type ReactNode,
} from "react";

const invalidateSpy = vi.hoisted(() => vi.fn());

// MeasureGroup's hooks are useThree (fiber selector), useRef (preview handle)
// and useInvalidateBurst's useEffect. Calling the component as a plain
// function outside a renderer works once those are inert: useEffect → no-op
// (kills the rAF burst), useRef → literal box, useThree → selector-aware mock
// over the hoisted invalidate spy (D5). Everything else comes from the real
// modules via spread (harness precedent: stage-annotation-gating.test.tsx).
vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useEffect: () => {
      /* no-op for unit tests */
    },
    useRef: <T,>(init: T) => ({ current: init }),
  };
});

vi.mock("@react-three/fiber", async () => {
  const actual = await vi.importActual<typeof import("@react-three/fiber")>(
    "@react-three/fiber",
  );
  const store = { invalidate: invalidateSpy };
  return {
    ...actual,
    useThree: (sel?: (s: typeof store) => unknown) => (sel ? sel(store) : store),
  };
});

import MeasureGroup, { type MeasureGroupProps } from "../canvas/MeasureGroup";
import MeasurementAnnotation from "../annotations/MeasurementAnnotation";
import {
  ROOM_FLOOR_NAME,
  type Measurement,
  type MeasurePoint,
} from "@/lib/3d/measurement";

// Recursive element collectors (collectByType idiom shared with the wrapper
// suites; collectWhere covers T15's D6 origin-prop detection of the
// module-private MeasurePreview).
function collectWhere(
  node: ReactNode,
  pred: (el: ReactElement) => boolean,
): ReactElement[] {
  const found: ReactElement[] = [];
  const walk = (n: ReactNode): void => {
    if (Array.isArray(n)) {
      n.forEach(walk);
      return;
    }
    if (!isValidElement(n)) return;
    if (pred(n)) found.push(n);
    const children = (n.props as { children?: ReactNode }).children;
    if (children !== undefined) walk(children);
  };
  walk(node);
  return found;
}

function collectByType(node: ReactNode, type: ElementType): ReactElement[] {
  return collectWhere(node, (el) => el.type === type);
}

const M1: Measurement = { id: "M1", a: [0, 0, 0], b: [1, 0, 0] };
const M2: Measurement = { id: "M2", a: [0, 0, 1], b: [0, 0, 3] };

type GroupProps = {
  name: string;
  onClick?: (e: unknown) => void;
  onPointerMove?: (e: unknown) => void;
};

function renderGroup(over: Partial<MeasureGroupProps> = {}): ReactElement {
  return MeasureGroup({
    armed: false,
    measurements: [],
    pendingPoint: null,
    rackIds: new Set(["rack-1"]),
    onPick: vi.fn(),
    onDelete: vi.fn(),
    children: null,
    ...over,
  }) as ReactElement;
}

describe("MeasureGroup controller contract (EBATT-310 Sprint 4, spec §4.3)", () => {
  it("T13: disarmed registers no handlers (zero raycast cost); armed registers onClick; onPointerMove only with a pending point", () => {
    const disarmed = renderGroup().props as GroupProps;
    expect(disarmed.name).toBe("MeasureGroup");
    expect(disarmed.onClick).toBeUndefined();
    expect(disarmed.onPointerMove).toBeUndefined();

    const armed = renderGroup({ armed: true }).props as GroupProps;
    expect(typeof armed.onClick).toBe("function");
    expect(armed.onPointerMove).toBeUndefined();

    const armedPending = renderGroup({ armed: true, pendingPoint: [1, 0, 1] })
      .props as GroupProps;
    expect(typeof armedPending.onClick).toBe("function");
    expect(typeof armedPending.onPointerMove).toBe("function");
  });

  it("T14: measurements map to MeasurementAnnotation elements with armed/onDelete threaded by reference", () => {
    const onDelete = vi.fn();
    const annotations = collectByType(
      renderGroup({ armed: true, measurements: [M1, M2], onDelete }),
      MeasurementAnnotation,
    );
    expect(annotations).toHaveLength(2);
    for (const [i, el] of annotations.entries()) {
      const props = el.props as {
        measurement: Measurement;
        armed: boolean;
        onDelete: (id: string) => void;
      };
      expect(props.measurement).toBe([M1, M2][i]);
      expect(props.armed).toBe(true);
      expect(props.onDelete).toBe(onDelete);
    }
  });

  it("T15: a pending point renders the MeasurementPending dot at the point and the origin-prop preview; no pending renders neither", () => {
    const pending: MeasurePoint = [1, 0, 2];
    const tree = renderGroup({ armed: true, pendingPoint: pending });
    const dots = collectWhere(
      tree,
      (el) =>
        el.type === "mesh" &&
        (el.props as { name?: string }).name === "MeasurementPending",
    );
    expect(dots).toHaveLength(1);
    expect((dots[0].props as { position: MeasurePoint }).position).toBe(pending);
    const previews = collectWhere(
      tree,
      (el) => (el.props as { origin?: unknown }).origin !== undefined,
    );
    expect(previews).toHaveLength(1);
    expect((previews[0].props as { origin: MeasurePoint }).origin).toBe(pending);

    const bare = renderGroup({ armed: true });
    expect(
      collectWhere(
        bare,
        (el) =>
          (el.props as { name?: string }).name === "MeasurementPending" ||
          (el.props as { origin?: unknown }).origin !== undefined,
      ),
    ).toHaveLength(0);
  });

  it("T16: onClick picks the first whitelisted hit under the delta gate and invalidates; an orbit drag (delta > 5) does neither", () => {
    const onPick = vi.fn();
    invalidateSpy.mockClear();
    const armed = renderGroup({ armed: true, onPick }).props as GroupProps;

    armed.onClick?.({
      intersections: [
        { object: { name: ROOM_FLOOR_NAME, parent: null }, point: { x: 1, y: 0, z: 2 } },
      ],
      delta: 3,
    });
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith([1, 0, 2]);
    expect(invalidateSpy).toHaveBeenCalledTimes(1);

    armed.onClick?.({
      intersections: [
        { object: { name: ROOM_FLOOR_NAME, parent: null }, point: { x: 1, y: 0, z: 2 } },
      ],
      delta: 9,
    });
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(invalidateSpy).toHaveBeenCalledTimes(1);
  });
});

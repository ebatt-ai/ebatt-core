import { describe, it, expect, vi } from "vitest";
import { isValidElement, type ElementType, type ReactElement, type ReactNode } from "react";

// Stage calls useWallPlacement, useLayoutEffect and useMemo. Calling the function
// directly outside a React renderer fails on hook init, so stub the React hooks to
// inert behaviours (useLayoutEffect -> no-op, useMemo -> run the factory eagerly) and
// the wall-placement hook to null — the same pattern as stage-annotation-gating.test.tsx.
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
import VentPortMarker from "../VentPortMarker";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import type { SceneControllerHandle } from "../canvas/SceneController";

const controllerRef = { current: null } as React.RefObject<SceneControllerHandle | null>;

const BASE_SCENE: SceneData = {
  room: { length: 8, width: 5, height: 3 },
  cabinets: [],
  roomAnalysis: {} as SceneData["roomAnalysis"],
  bestCandidateId: "cand-1",
  ventPorts: [
    { id: "port-1", wall: "south", offset: 2, type: "inlet", airflow: "natural" },
    { id: "port-2", wall: "north", offset: 2.5, type: "outlet", airflow: "fan" },
  ],
};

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

function renderScene(scene: SceneData): ReactElement {
  return Stage({
    sceneData: scene,
    controllerRef,
    showAnnotations: true,
    sectionActive: false,
  }) as ReactElement;
}

describe("Stage → vent labels and the inlet/outlet dimension (EBATT-818 §4.5)", () => {
  it("draws one VentDimension group and hands each marker its derived flow label", () => {
    const tree = renderScene({ ...BASE_SCENE, ventilationFlowM3h: 1000 });

    const groups = collectByType(tree, "group").filter(
      (el) => (el.props as { name?: string }).name === "VentDimension",
    );
    expect(groups).toHaveLength(1);

    const markers = collectByType(tree, VentPortMarker);
    expect(markers).toHaveLength(2);
    const labels = markers.map((m) => (m.props as { label?: string | null }).label);
    expect(labels).toEqual(["A ≥ 28·Q = 28000 cm²", "Forced 1000 m³/h"]);
  });

  it("still draws the dimension without a stored flow and hands every marker a null label", () => {
    const tree = renderScene(BASE_SCENE);

    const groups = collectByType(tree, "group").filter(
      (el) => (el.props as { name?: string }).name === "VentDimension",
    );
    expect(groups).toHaveLength(1);

    const markers = collectByType(tree, VentPortMarker);
    expect(markers).toHaveLength(2);
    for (const marker of markers) {
      expect((marker.props as { label?: string | null }).label ?? null).toBeNull();
    }
  });
});

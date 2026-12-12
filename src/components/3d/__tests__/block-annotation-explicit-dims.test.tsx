import { describe, it, expect, vi } from "vitest";
import { Children, isValidElement, type ReactElement } from "react";

// Block uses useRef + useLayoutEffect (Shelves uses no hooks). Calling the
// component functions directly outside a React renderer fails on hook init,
// so stub the hooks to inert no-ops — same technique as
// spatial-cabinet-annotations.test.tsx, with useLayoutEffect added because
// Block uses it instead of useEffect (useEffect kept stubbed for safety).
// Other React APIs (createElement, Children, isValidElement) still come from
// the real react module via spread.
vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useRef: <T,>(initial: T | null = null) => ({ current: initial }),
    useEffect: () => {
      /* no-op for unit tests */
    },
    useLayoutEffect: () => {
      /* no-op for unit tests */
    },
    // Block's useQualityMode consumes QualityModeContext; this direct-call
    // harness mounts no provider. "engineering" is DEFAULT_QUALITY_MODE and
    // the resolveMaterialProps identity path — exactly what the real
    // useContext would return under a renderer with no provider. Safe as a
    // blanket stub here: Block is the only hook-running component this file
    // invokes and QualityModeContext is the only context it consumes.
    useContext: () => "engineering",
  };
});

import Block from "../canvas/Block";
import Shelves from "../canvas/Shelves";
import DimensionAnnotation from "../annotations/DimensionAnnotation";
import { data as optimalData } from "@/lib/3d/fixtures/optimal";
import processBatterySystemData from "@/lib/3d/process-battery-system";

type Triple = [number, number, number];

function getAnnotationChildren(element: ReactElement): ReactElement[] {
  return Children.toArray(
    (element.props as { children: React.ReactNode }).children,
  ).filter(
    (child): child is ReactElement =>
      isValidElement(child) && child.type === DimensionAnnotation,
  );
}

function byDimension(nodes: ReactElement[], d: string): ReactElement {
  const node = nodes.find(
    (n) => (n.props as { dimension: string }).dimension === d,
  );
  if (!node) throw new Error(`Missing ${d} DimensionAnnotation`);
  return node;
}

const dims = (
  node: ReactElement,
): { objectSize: Triple; objectCenter: Triple } =>
  node.props as { objectSize: Triple; objectCenter: Triple };

function expectTripleCloseTo(actual: Triple, expected: Triple): void {
  expect(actual).toHaveLength(3);
  for (let i = 0; i < 3; i++) expect(actual[i]).toBeCloseTo(expected[i], 9);
}

describe("Block annotation explicit-dims fallback (EBATT-293)", () => {
  const size: Triple = [0.6, 0.003, 0.4];

  it("T1 fallback size: annotation without caller dims receives the Block's own size as objectSize", () => {
    const element = Block({
      size,
      annotations: { width: { anchor: [0, 1, 1] as Triple } },
    });
    const nodes = getAnnotationChildren(element);
    expect(nodes).toHaveLength(1);
    expect(dims(nodes[0]).objectSize).toEqual([0.6, 0.003, 0.4]);
  });

  it("T2 fallback center: objectCenter is the anchor-scaled half-size", () => {
    const element = Block({
      size,
      annotations: { width: { anchor: [0, 1, 1] as Triple } },
    });
    const nodes = getAnnotationChildren(element);
    expect(nodes).toHaveLength(1);
    expectTripleCloseTo(dims(nodes[0]).objectCenter, [0, 0.0015, 0.2]);
  });

  it("T3 missing anchor: objectCenter falls back to origin, objectSize to the Block size", () => {
    const element = Block({
      size,
      annotations: { height: {} },
    });
    const nodes = getAnnotationChildren(element);
    expect(nodes).toHaveLength(1);
    expect(dims(nodes[0]).objectCenter).toEqual([0, 0, 0]);
    expect(dims(nodes[0]).objectSize).toEqual([0.6, 0.003, 0.4]);
  });

  it("T4 caller precedence: explicit objectCenter/objectSize pass through byte-identical (Batteries.tsx width convention)", () => {
    // Values copied from Batteries.tsx's width config (optimal battery, meters).
    const battery = { width: 0.137, height: 0.213, depth: 0.228 };
    const callerCenter: Triple = [0, battery.height / 2, battery.depth / 2];
    const callerSize: Triple = [battery.width, 0, 0];
    const element = Block({
      size,
      annotations: {
        width: {
          anchor: [0, 1, 1] as Triple,
          objectCenter: callerCenter,
          objectSize: callerSize,
        },
      },
    });
    const node = getAnnotationChildren(element)[0];
    // Same references, not merely equal values — the fallback must not
    // recompute or clone what the caller supplied.
    expect(dims(node).objectSize).toBe(callerSize);
    expect(dims(node).objectCenter).toBe(callerCenter);
  });

  it("T5 Shelves integration: only the top shelf carries annotations; all three resolve to shelf-local explicit dims", () => {
    // Processed (meter) values — the raw fixture's inner_width is 0 until
    // processBatterySystemData derives inner dimensions.
    const data = processBatterySystemData(optimalData);
    const shelves = Shelves({ data });
    expect(shelves).toHaveLength(data.layout.selected_shelves_per_compartment);

    const annotated = shelves.filter(
      (el) =>
        Object.keys(
          (el.props as { annotations?: Record<string, unknown> }).annotations ??
            {},
        ).length > 0,
    );
    expect(annotated).toHaveLength(1);
    expect(annotated[0]).toBe(shelves[shelves.length - 1]);

    const blockProps = annotated[0].props as Parameters<typeof Block>[0];
    const shelfSize: Triple = [
      data.cabinet.inner_width,
      data.clearances.shelf_thickness,
      data.cabinet.inner_depth,
    ];
    expect(shelfSize[0]).toBeGreaterThan(0);
    expect(blockProps.size).toEqual(shelfSize);

    const element = Block(blockProps);
    const nodes = getAnnotationChildren(element);
    expect(nodes).toHaveLength(3);

    for (const node of nodes) {
      expect(dims(node).objectSize).toEqual(shelfSize);
    }

    const [w, t, d] = shelfSize;
    // Anchor-derived centers per Shelves.tsx configs:
    // width anchor [0,1,1], depth anchor [-1,1,0], height anchor [-1,0,1].
    expectTripleCloseTo(dims(byDimension(nodes, "width")).objectCenter, [
      0,
      t / 2,
      d / 2,
    ]);
    expectTripleCloseTo(dims(byDimension(nodes, "depth")).objectCenter, [
      -w / 2,
      t / 2,
      0,
    ]);
    expectTripleCloseTo(dims(byDimension(nodes, "height")).objectCenter, [
      -w / 2,
      0,
      d / 2,
    ]);
  });

  it("T6 family does not leak onto the mesh: destructured out of the rest-spread (EBATT-308 Sprint 4)", () => {
    const element = Block({ size, family: "battery" });
    expect("family" in (element.props as Record<string, unknown>)).toBe(false);
  });

  it("T7 engineering identity: material element props are byte-identical to today's render even with a family declared", () => {
    const element = Block({
      size,
      family: "battery",
      materialProps: { color: "#134333" },
    });
    const material = Children.toArray(
      (element.props as { children: React.ReactNode }).children,
    ).find(
      (child): child is ReactElement =>
        isValidElement(child) && child.type === "meshStandardMaterial",
    );
    if (!material) throw new Error("Missing meshStandardMaterial child");
    expect(material.props).toEqual({
      roughness: 0.75,
      metalness: 1,
      transparent: true,
      opacity: 0.96,
      color: "#134333",
    });
  });
});

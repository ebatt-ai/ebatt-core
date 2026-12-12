import { describe, it, expect, vi } from "vitest";
import { Children, isValidElement, type ReactElement } from "react";

// SpatialCabinet uses useRef/useEffect (BUG-FIX-93). Calling the function
// directly outside a React renderer fails on hook init. Stub these two hooks
// to inert no-ops so the function body runs and we can inspect the returned
// JSX. Other React APIs (createElement, Children, isValidElement) still come
// from the real react module via spread.
vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useRef: <T,>(initial: T | null = null) => ({ current: initial }),
    useEffect: () => {
      /* no-op for unit tests */
    },
  };
});

import SpatialCabinet from "../canvas/SpatialCabinet";
import ClearanceAnnotations from "../canvas/ClearanceAnnotations";
import DimensionAnnotation from "../annotations/DimensionAnnotation";
import { data as optimalData } from "@/lib/3d/fixtures/optimal";
import processBatterySystemData from "@/lib/3d/process-battery-system";
import {
  computeBatteryRowLayout,
  actualSideClearance,
} from "@/lib/3d/battery-row-layout";
import type { BatterySystemData } from "@/lib/3d/battery-system-schema";
import type { PositionedCabinet } from "@/lib/3d/spatial-bridge";

const baseCabinet: PositionedCabinet = {
  kind: "cabinet",
  position: { x: 0, y: 0, z: 0 },
  rotation: 0,
  data: optimalData,
  isCompliant: true,
  violations: [],
  rackId: "rack-test",
  batteryCount: 4,
};

function getDimensionChildren(element: ReactElement): {
  width: ReactElement;
  depth: ReactElement;
  height: ReactElement;
} {
  const children = Children.toArray(
    (element.props as { children: React.ReactNode }).children,
  );
  const dims = children.filter(
    (child): child is ReactElement =>
      isValidElement(child) && child.type === DimensionAnnotation,
  );
  const byDim = (d: string): ReactElement => {
    const node = dims.find(
      (n) => (n.props as { dimension: string }).dimension === d,
    );
    if (!node) throw new Error(`Missing ${d} DimensionAnnotation`);
    return node;
  };
  return { width: byDim("width"), depth: byDim("depth"), height: byDim("height") };
}

describe("SpatialCabinet dimension annotations (BUG-FIX-98 Path B+)", () => {
  it("T1 visibility: passes positive objectSize on the dimension axis so DimensionAnnotation visibility gate passes", () => {
    const element = SpatialCabinet({
      cabinet: baseCabinet,
      showAnnotations: true,
    }) as ReactElement;
    const { width, depth, height } = getDimensionChildren(element);

    const widthSize = (width.props as { objectSize: [number, number, number] })
      .objectSize;
    const depthSize = (depth.props as { objectSize: [number, number, number] })
      .objectSize;
    const heightSize = (height.props as { objectSize: [number, number, number] })
      .objectSize;

    expect(widthSize[0]).toBe(optimalData.cabinet.width);
    expect(widthSize[0]).toBeGreaterThan(0);
    expect(depthSize[2]).toBe(optimalData.cabinet.depth);
    expect(depthSize[2]).toBeGreaterThan(0);
    expect(heightSize[1]).toBe(optimalData.cabinet.height);
    expect(heightSize[1]).toBeGreaterThan(0);

    for (const node of [width, depth, height]) {
      const center = (node.props as {
        objectCenter: [number, number, number];
      }).objectCenter;
      expect(center).toHaveLength(3);
      for (const v of center) expect(typeof v).toBe("number");
    }
  });

  it("T2 rotation-invariance: objectSize values are independent of cabinet.rotation (regression for Bug A)", () => {
    const rotations = [0, Math.PI / 4, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
    for (const rotation of rotations) {
      const element = SpatialCabinet({
        cabinet: { ...baseCabinet, rotation },
        showAnnotations: true,
      }) as ReactElement;
      const { width, depth, height } = getDimensionChildren(element);

      const widthSize = (width.props as {
        objectSize: [number, number, number];
      }).objectSize;
      const depthSize = (depth.props as {
        objectSize: [number, number, number];
      }).objectSize;
      const heightSize = (height.props as {
        objectSize: [number, number, number];
      }).objectSize;

      expect(widthSize[0]).toBe(optimalData.cabinet.width);
      expect(depthSize[2]).toBe(optimalData.cabinet.depth);
      expect(heightSize[1]).toBe(optimalData.cabinet.height);
    }
  });

  it("T3 overflow-no-protrusion: objectSize stays at cabinet outer width even when batteries overflow (regression for Bug B)", () => {
    const epsilon = 0.001;
    const overflowData = {
      ...optimalData,
      layout: {
        ...optimalData.layout,
        remaining_width_per_shelf: -50,
      },
    };
    const element = SpatialCabinet({
      cabinet: { ...baseCabinet, data: overflowData },
      showAnnotations: true,
    }) as ReactElement;
    const { width } = getDimensionChildren(element);

    const widthSize = (width.props as { objectSize: [number, number, number] })
      .objectSize;
    const widthCenter = (width.props as {
      objectCenter: [number, number, number];
    }).objectCenter;

    // objectSize[0] is the cabinet outer width — NOT inflated by overflow batteries.
    expect(widthSize[0]).toBe(optimalData.cabinet.width);

    // Line endpoints sit at objectCenter[0] ± objectSize[0]/2; both must lie
    // within ±cabinet.width/2 (i.e. within the cabinet outer wall) up to epsilon.
    const halfOuter = optimalData.cabinet.width / 2;
    const leftEndpoint = widthCenter[0] - widthSize[0] / 2;
    const rightEndpoint = widthCenter[0] + widthSize[0] / 2;
    expect(Math.abs(leftEndpoint)).toBeLessThanOrEqual(halfOuter + epsilon);
    expect(Math.abs(rightEndpoint)).toBeLessThanOrEqual(halfOuter + epsilon);
  });

  it("T4 (KEEP) refs attached to outer group and to each DimensionAnnotation (BUG-FIX-93 guard)", () => {
    const element = SpatialCabinet({
      cabinet: baseCabinet,
      showAnnotations: true,
    }) as ReactElement;

    const groupRef = (element.props as { ref?: unknown }).ref;
    expect(groupRef).not.toBeNull();
    expect(groupRef).not.toBeUndefined();
    expect(typeof groupRef).toBe("object");

    const { width, depth, height } = getDimensionChildren(element);
    for (const node of [width, depth, height]) {
      const ref = (node.props as { ref?: unknown }).ref;
      expect(ref).not.toBeNull();
      expect(ref).not.toBeUndefined();
      expect(typeof ref).toBe("object");
    }
  });

  it("BUG-FIX-146 — cabinet dimensions use a visibleDistance large enough for orthographic Front view", () => {
    const element = SpatialCabinet({
      cabinet: baseCabinet,
      showAnnotations: true,
    }) as ReactElement;
    const { width, depth, height } = getDimensionChildren(element);

    for (const node of [width, depth, height]) {
      const visibleDistance = (node.props as { visibleDistance: number })
        .visibleDistance;
      expect(visibleDistance).toBeGreaterThanOrEqual(30);
    }
  });

  it("BUG-FIX-145 — skips rendering and warns when cabinet dimensions are missing or zero", () => {
    const degenerate: PositionedCabinet = {
      ...baseCabinet,
      data: {
        ...optimalData,
        cabinet: {
          ...optimalData.cabinet,
          width: 0,
          height: 0,
          depth: 0,
        },
      },
    };

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const result = SpatialCabinet({ cabinet: degenerate });
      expect(result).toBeNull();
      expect(warnSpy).toHaveBeenCalled();
      const firstArg = warnSpy.mock.calls[0]?.[0];
      expect(typeof firstArg).toBe("string");
      expect(firstArg as string).toContain("rack-test");
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("T5 (KEEP) renders three DimensionAnnotation children — one per dimension — at the SpatialCabinet level (BUG-FIX-67 guard)", () => {
    const element = SpatialCabinet({
      cabinet: baseCabinet,
      showAnnotations: true,
    }) as ReactElement;
    const children = Children.toArray(
      (element.props as { children: React.ReactNode }).children,
    );

    const dimensionNodes = children.filter(
      (child): child is ReactElement =>
        isValidElement(child) && child.type === DimensionAnnotation,
    );

    expect(dimensionNodes).toHaveLength(3);

    const dimensions = dimensionNodes
      .map((node) => (node.props as { dimension: string }).dimension)
      .sort();
    expect(dimensions).toEqual(["depth", "height", "width"]);

    for (const node of dimensionNodes) {
      const label = (node.props as { label?: string }).label ?? "";
      expect(label).toMatch(/Cabinet/);
    }
  });

  // Count cabinet DimensionAnnotation children directly (do NOT use
  // getDimensionChildren — it throws when a dimension is missing, which is the
  // expected state once the gate is off).
  function countDimensionChildren(element: ReactElement): number {
    return Children.toArray(
      (element.props as { children: React.ReactNode }).children,
    ).filter(
      (child): child is ReactElement =>
        isValidElement(child) && child.type === DimensionAnnotation,
    ).length;
  }

  it("§8.A gate-off (#230 regression): default and showAnnotations=false render zero cabinet DimensionAnnotation children", () => {
    const defaultElement = SpatialCabinet({ cabinet: baseCabinet }) as ReactElement;
    expect(countDimensionChildren(defaultElement)).toBe(0);

    const offElement = SpatialCabinet({
      cabinet: baseCabinet,
      showAnnotations: false,
    }) as ReactElement;
    expect(countDimensionChildren(offElement)).toBe(0);
  });

  it("§8.A gate-on: showAnnotations=true renders exactly the three depth/height/width cabinet annotations, each with a Cabinet* label", () => {
    const element = SpatialCabinet({
      cabinet: baseCabinet,
      showAnnotations: true,
    }) as ReactElement;

    const dimensionNodes = Children.toArray(
      (element.props as { children: React.ReactNode }).children,
    ).filter(
      (child): child is ReactElement =>
        isValidElement(child) && child.type === DimensionAnnotation,
    );

    expect(dimensionNodes).toHaveLength(3);

    const dimensions = dimensionNodes
      .map((node) => (node.props as { dimension: string }).dimension)
      .sort();
    expect(dimensions).toEqual(["depth", "height", "width"]);

    for (const node of dimensionNodes) {
      const label = (node.props as { label?: string }).label ?? "";
      expect(label).toMatch(/^Cabinet/);
    }
  });

  it("§8.A toggle parity: cabinet annotation count tracks the showAnnotations flag (false -> 0, true -> 3)", () => {
    const off = SpatialCabinet({
      cabinet: baseCabinet,
      showAnnotations: false,
    }) as ReactElement;
    const on = SpatialCabinet({
      cabinet: baseCabinet,
      showAnnotations: true,
    }) as ReactElement;

    expect(countDimensionChildren(off)).toBe(0);
    expect(countDimensionChildren(on)).toBe(3);
  });
});

// EBATT-274 Sprint 2 (issue #229): the SIDE clearance annotation must show the
// ACTUAL remaining per-side clearance (= (inner_width - rowWidth)/2), not the
// entered minimum `clearances.side`. Inputs MUST be meter-scaled, so feed
// ClearanceAnnotations the output of processBatterySystemData (NOT the raw
// fixture). The component reads no React hooks, so the file-level vi.mock("react")
// is inert here.
describe("ClearanceAnnotations side clearance (EBATT-274 Sprint 2, #229)", () => {
  // Reimplemented 1-line formatter mirroring ClearanceAnnotations.fmt.
  const fmt = (meters: number): string => `${Math.round(meters * 1000)}mm`;

  const rowLayoutInputFrom = (data: BatterySystemData) => ({
    innerWidth: data.cabinet.inner_width,
    batteryWidth: data.battery.width,
    numBlocksWidth: data.layout.selected_num_blocks_width,
    availableWidthPerShelf: data.layout.available_width_per_shelf,
    betweenBlocks: data.clearances.between_blocks,
    side: data.clearances.side,
  });

  // Pull the DimensionAnnotation children out of the ClearanceAnnotations group.
  const clearanceDims = (element: ReactElement): ReactElement[] =>
    Children.toArray(
      (element.props as { children: React.ReactNode }).children,
    ).filter(
      (child): child is ReactElement =>
        isValidElement(child) && child.type === DimensionAnnotation,
    );

  // Disambiguate the side annotation from the "Gap" between-blocks annotation
  // (both have dimension="width") by the "Side " label prefix.
  const sideDim = (element: ReactElement): ReactElement | undefined =>
    clearanceDims(element).find(
      (n) =>
        (n.props as { dimension: string }).dimension === "width" &&
        ((n.props as { label?: string }).label ?? "").startsWith("Side "),
    );

  it("T-S2-1: side label shows the actual remaining clearance, >= entered side minimum", () => {
    const data = processBatterySystemData(optimalData);
    const expected = actualSideClearance(
      computeBatteryRowLayout(rowLayoutInputFrom(data)),
      data.cabinet.inner_width,
    );

    const element = ClearanceAnnotations({ data, visible: true }) as ReactElement;
    const side = sideDim(element);
    expect(side).toBeDefined();

    const label = (side!.props as { label: string }).label;
    expect(label).toBe(`Side ${fmt(expected)}`);

    // Fitting layout: the actual clearance honors the entered minimum.
    expect(expected).toBeGreaterThanOrEqual(data.clearances.side - 1e-9);
  });

  it("T-S2-2: side annotation geometry spans the true gap (row edge -> inner wall)", () => {
    const data = processBatterySystemData(optimalData);
    const expected = actualSideClearance(
      computeBatteryRowLayout(rowLayoutInputFrom(data)),
      data.cabinet.inner_width,
    );

    const element = ClearanceAnnotations({ data, visible: true }) as ReactElement;
    const side = sideDim(element);
    expect(side).toBeDefined();

    const objectSize = (side!.props as {
      objectSize: [number, number, number];
    }).objectSize;
    const objectCenter = (side!.props as {
      objectCenter: [number, number, number];
    }).objectCenter;

    expect(objectSize[0]).toBeCloseTo(expected, 9);
    // Side spans the full cabinet depth (distinguishes it structurally from "Gap").
    expect(objectSize[2]).toBeCloseTo(data.cabinet.inner_depth, 9);
    expect(objectCenter[0]).toBeCloseTo(
      data.cabinet.inner_width / 2 - expected / 2,
      9,
    );
  });

  it("T-S2-3: overflowing layout hides the side annotation (no 'Side ' width annotation)", () => {
    const base = processBatterySystemData(optimalData);
    const rowWidth = computeBatteryRowLayout(rowLayoutInputFrom(base)).rowWidth;

    // Shrink inner_width so actualSide = (inner_width - rowWidth)/2 <= 0.001.
    // rowWidth does not depend on inner_width, so this forces the gate closed.
    const overflowData: BatterySystemData = {
      ...base,
      cabinet: { ...base.cabinet, inner_width: rowWidth + 0.001 },
    };

    const element = ClearanceAnnotations({
      data: overflowData,
      visible: true,
    }) as ReactElement;

    const sideNodes = clearanceDims(element).filter((n) =>
      ((n.props as { label?: string }).label ?? "").startsWith("Side "),
    );
    expect(sideNodes).toHaveLength(0);
  });
});

// EBATT-281 Sprint 2 (issue #224): the above-terminals clearance annotation must
// read explicitly as the terminal-to-shelf-above height. This is a RELABEL of the
// existing height-axis clearance annotation ("Above Nmm" -> "Terminal to shelf
// Nmm"), NOT a new/duplicate annotation; geometry (objectSize/objectCenter) and
// value (clearances.above_terminals) are unchanged. Inputs are meter-scaled via
// processBatterySystemData, mirroring the EBATT-274 block above.
describe("ClearanceAnnotations above-terminals relabel (EBATT-281 Sprint 2, #224)", () => {
  // Reimplemented 1-line formatter mirroring ClearanceAnnotations.fmt.
  const fmt = (meters: number): string => `${Math.round(meters * 1000)}mm`;

  // Pull the DimensionAnnotation children out of the ClearanceAnnotations group.
  const clearanceDims = (element: ReactElement): ReactElement[] =>
    Children.toArray(
      (element.props as { children: React.ReactNode }).children,
    ).filter(
      (child): child is ReactElement =>
        isValidElement(child) && child.type === DimensionAnnotation,
    );

  // The above-terminals annotation is the ONLY height-axis clearance annotation
  // (rear/side are depth/width, between is width), so find it by dimension +
  // the "Terminal to shelf " label prefix unambiguously.
  const aboveDim = (element: ReactElement): ReactElement | undefined =>
    clearanceDims(element).find(
      (n) =>
        (n.props as { dimension: string }).dimension === "height" &&
        ((n.props as { label?: string }).label ?? "").startsWith(
          "Terminal to shelf ",
        ),
    );

  it("T-S2b-1: above-terminals label reads 'Terminal to shelf Nmm' with the unchanged height value", () => {
    const data = processBatterySystemData(optimalData);

    const element = ClearanceAnnotations({ data, visible: true }) as ReactElement;
    const above = aboveDim(element);
    expect(above).toBeDefined();

    const label = (above!.props as { label: string }).label;
    expect(label).toBe(`Terminal to shelf ${fmt(data.clearances.above_terminals)}`);

    // Geometry/value unchanged by the relabel: objectSize[1] == above_terminals.
    const objectSize = (above!.props as {
      objectSize: [number, number, number];
    }).objectSize;
    expect(objectSize[1]).toBeCloseTo(data.clearances.above_terminals, 9);
  });

  it("T-S2b-2: relabel is not a duplicate — no 'Above ' label, exactly one height-axis clearance annotation", () => {
    const data = processBatterySystemData(optimalData);

    const element = ClearanceAnnotations({ data, visible: true }) as ReactElement;

    // The old "Above " label must be gone (regression guard against a stray dup).
    const oldLabelNodes = clearanceDims(element).filter((n) =>
      ((n.props as { label?: string }).label ?? "").startsWith("Above "),
    );
    expect(oldLabelNodes).toHaveLength(0);

    // Exactly one height-axis clearance annotation exists (the relabeled one).
    const heightNodes = clearanceDims(element).filter(
      (n) => (n.props as { dimension: string }).dimension === "height",
    );
    expect(heightNodes).toHaveLength(1);
  });
});

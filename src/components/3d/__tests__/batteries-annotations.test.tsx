import { describe, it, expect } from "vitest";
import { type ReactElement } from "react";

import Batteries from "../canvas/Batteries";
import { data as optimalData } from "@/lib/3d/fixtures/optimal";

type BatteryAnnotations = Partial<
  Record<
    "width" | "depth" | "height",
    {
      objectCenter?: [number, number, number];
      objectSize?: [number, number, number];
    }
  >
>;

function getAnnotatedBlock(
  elements: ReactElement[],
): { width: NonNullable<BatteryAnnotations["width"]>; depth: NonNullable<BatteryAnnotations["depth"]>; height: NonNullable<BatteryAnnotations["height"]> } {
  const annotated = elements.find((el) => {
    const ann = (el.props as { annotations?: BatteryAnnotations }).annotations;
    return ann !== undefined && Object.keys(ann).length === 3;
  });
  if (!annotated) {
    throw new Error("Could not locate the annotated battery <Block>");
  }
  const ann = (annotated.props as { annotations: BatteryAnnotations }).annotations;
  if (!ann.width || !ann.depth || !ann.height) {
    throw new Error("Annotated block is missing one of width/depth/height");
  }
  return { width: ann.width, depth: ann.depth, height: ann.height };
}

describe("Batteries dimension annotations (BUG-FIX-101 Path B+)", () => {
  // Sanity: the regression fixture must have battery.width !== battery.depth
  // for the negative assertion (T2) to be meaningful.
  it("fixture invariant: battery.width !== battery.depth", () => {
    expect(optimalData.battery.width).not.toBe(optimalData.battery.depth);
  });

  it("T1 axis-correctness: each annotation's objectSize is a unit-axis vector with magnitude == the matching local battery dimension", () => {
    const elements = Batteries({
      data: optimalData,
      targetBatteryCount: undefined,
    });
    const { width, depth, height } = getAnnotatedBlock(elements);

    expect(width.objectSize).toEqual([optimalData.battery.width, 0, 0]);
    expect(depth.objectSize).toEqual([0, 0, optimalData.battery.depth]);
    expect(height.objectSize).toEqual([0, optimalData.battery.height, 0]);
  });

  it("T2 regression-against-swap: width axis size != battery.depth and depth axis size != battery.width", () => {
    const elements = Batteries({
      data: optimalData,
      targetBatteryCount: undefined,
    });
    const { width, depth } = getAnnotatedBlock(elements);

    expect(width.objectSize?.[0]).toBe(optimalData.battery.width);
    expect(width.objectSize?.[0]).not.toBe(optimalData.battery.depth);

    expect(depth.objectSize?.[2]).toBe(optimalData.battery.depth);
    expect(depth.objectSize?.[2]).not.toBe(optimalData.battery.width);
  });

  it("T3 objectCenter sits on the anchor corner of the unrotated block", () => {
    const elements = Batteries({
      data: optimalData,
      targetBatteryCount: undefined,
    });
    const { width, depth, height } = getAnnotatedBlock(elements);

    expect(width.objectCenter).toEqual([
      0,
      optimalData.battery.height / 2,
      optimalData.battery.depth / 2,
    ]);
    expect(depth.objectCenter).toEqual([
      optimalData.battery.width / 2,
      optimalData.battery.height / 2,
      0,
    ]);
    expect(height.objectCenter).toEqual([
      -optimalData.battery.width / 2,
      0,
      optimalData.battery.depth / 2,
    ]);
  });
});

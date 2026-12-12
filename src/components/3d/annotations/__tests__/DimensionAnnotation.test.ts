import { describe, it, expect } from "vitest";
import { Vector3 } from "three";

import { getAnnotationOpacity } from "../DimensionAnnotation";
import { type RelativeCameraPosition } from "../../hooks/useRelativeCameraPosition";

const minOpacity = 0.01;

const frontView: RelativeCameraPosition = {
  vertical: "center",
  horizontal: "front",
  isFront: true,
  isLeft: false,
  distance: 12,
  verticalAngle: 0,
  horizontalAngle: 0,
  direction: new Vector3(0, 0, 0),
  cameraForward: new Vector3(0, 0, 0),
};

const sideView: RelativeCameraPosition = {
  vertical: "center",
  horizontal: "right",
  isFront: false,
  isLeft: false,
  distance: 12,
  verticalAngle: 0,
  horizontalAngle: 0,
  direction: new Vector3(0, 0, 0),
  cameraForward: new Vector3(0, 0, 0),
};

const planView: RelativeCameraPosition = {
  vertical: "above",
  horizontal: "front",
  isFront: true,
  isLeft: false,
  distance: 12,
  verticalAngle: Math.PI / 2,
  horizontalAngle: 0,
  direction: new Vector3(0, 0, 0),
  cameraForward: new Vector3(0, 0, 0),
};

describe("getAnnotationOpacity — Front view (BUG-FIX-146 positive cases)", () => {
  it("depth dimension in Front view (distance=12, visibleDistance=100) returns 1 (visible)", () => {
    expect(getAnnotationOpacity("depth", true, 100, frontView)).toBe(1);
  });

  it("width dimension in Front view (distance=12, visibleDistance=100) returns 1 (visible)", () => {
    expect(getAnnotationOpacity("width", true, 100, frontView)).toBe(1);
  });

  it("height dimension in Front view (distance=12, visibleDistance=100) returns 1 (visible)", () => {
    expect(getAnnotationOpacity("height", true, 100, frontView)).toBe(1);
  });
});

describe("getAnnotationOpacity — intentional hides preserved (regression)", () => {
  it("width dimension in Side view still hides (left/right gate)", () => {
    expect(getAnnotationOpacity("width", true, 100, sideView)).toBe(minOpacity);
  });

  it("height dimension in Plan view still hides (isAbove gate)", () => {
    expect(getAnnotationOpacity("height", true, 100, planView)).toBe(minOpacity);
  });

  it("any dimension hides when distance > visibleDistance", () => {
    const farFrontView: RelativeCameraPosition = { ...frontView, distance: 200 };
    expect(getAnnotationOpacity("width", true, 100, farFrontView)).toBe(minOpacity);
    expect(getAnnotationOpacity("depth", true, 100, farFrontView)).toBe(minOpacity);
    expect(getAnnotationOpacity("height", true, 100, farFrontView)).toBe(minOpacity);
  });

  it("autoHide=false bypasses all gates", () => {
    expect(getAnnotationOpacity("width", false, 1, sideView)).toBe(1);
    expect(getAnnotationOpacity("height", false, 1, planView)).toBe(1);
  });
});

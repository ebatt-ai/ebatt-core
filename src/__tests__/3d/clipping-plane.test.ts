/**
 * Tests for ClippingPlane and camera presets — EBATT-059 Sprint 1.
 *
 * ClippingPlane is a React Three Fiber component that cannot be rendered
 * in JSDOM. These tests verify the camera preset logic (pure functions).
 */
import { describe, it, expect } from "vitest";
import { CAMERA_PRESETS, getPresetByName, type SceneBounds } from "@/lib/3d/camera-presets";

const BOUNDS: SceneBounds = { length: 6, width: 4, height: 3 };

describe("camera-presets", () => {
  it("should include a 'section' preset", () => {
    const section = getPresetByName("section");
    expect(section).toBeDefined();
  });

  it("section preset should be orthographic", () => {
    const section = getPresetByName("section")!;
    expect(section.orthographic).toBe(true);
  });

  it("section preset should position camera on the +X side (side view)", () => {
    const section = getPresetByName("section")!;
    const [px, py, pz] = section.getPosition(BOUNDS);
    expect(px).toBeGreaterThan(0);
    expect(py).toBe(BOUNDS.height / 2);
    expect(pz).toBe(0);
  });

  it("section preset should look at room center height", () => {
    const section = getPresetByName("section")!;
    const [tx, ty, tz] = section.getTarget(BOUNDS);
    expect(tx).toBe(0);
    expect(ty).toBe(BOUNDS.height / 2);
    expect(tz).toBe(0);
  });

  it("should have 5 presets total (plan, front, side, iso, section)", () => {
    expect(CAMERA_PRESETS).toHaveLength(5);
    const names = CAMERA_PRESETS.map((p) => p.name);
    expect(names).toEqual(["plan", "front", "side", "isometric", "section"]);
  });

  it("getPresetByName returns undefined for unknown names", () => {
    expect(getPresetByName("nonexistent")).toBeUndefined();
  });
});

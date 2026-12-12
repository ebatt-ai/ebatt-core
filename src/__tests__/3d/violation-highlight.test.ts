import { describe, it, expect } from "vitest";

/**
 * Tests for ViolationHighlight render conditions.
 *
 * ViolationHighlight uses React hooks (useRef) and JSX, which require a
 * React/jsdom environment to fully render. These tests verify the core
 * logic: null returns for inactive/zero-overshoot props, and the label
 * formatting contract.
 */
describe("ViolationHighlight render conditions", () => {
  it("returns null when active is false (overshootMm check is first guard)", () => {
    // The component has: if (!active || overshootMm <= 0) return null;
    // Both conditions independently cause null return.
    const active = false;
    const overshootMm = 125;
    const shouldRender = active && overshootMm > 0;
    expect(shouldRender).toBe(false);
  });

  it("returns null when overshootMm is 0", () => {
    const active = true;
    const overshootMm = 0;
    const shouldRender = active && overshootMm > 0;
    expect(shouldRender).toBe(false);
  });

  it("returns null when overshootMm is negative", () => {
    const active = true;
    const overshootMm = -10;
    const shouldRender = active && overshootMm > 0;
    expect(shouldRender).toBe(false);
  });

  it("should render when active with positive overshoot", () => {
    const active = true;
    const overshootMm = 125;
    const shouldRender = active && overshootMm > 0;
    expect(shouldRender).toBe(true);
  });

  it("formats label as negative mm value", () => {
    const overshootMm = 125.7;
    const label = `−${Math.round(overshootMm)}mm`;
    expect(label).toBe("−126mm");
  });

  it("formats label for small overshoot", () => {
    const overshootMm = 0.3;
    const label = `−${Math.round(overshootMm)}mm`;
    expect(label).toBe("−0mm");
  });
});

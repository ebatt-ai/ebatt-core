// @vitest-environment jsdom
/**
 * BUG-FIX-69 — Shift+left-drag pan in 3D Room Layout.
 *
 * Verifies that the keyboard-listener swap on Controls.tsx toggles
 * controls.mouseButtons.left between ACTION.ROTATE (1) and ACTION.TRUCK (2)
 * while Shift is held, and cleans up on unmount.
 *
 * camera-controls v3.1.2 has no MouseButtons.shiftLeft property; the modifier
 * gesture is implemented as a runtime swap on `mouseButtons.left`.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const ACTION_ROTATE = 1;
const ACTION_TRUCK = 2;

type MockMouseButtons = { left: number; middle: number; right: number; wheel: number };
type MockControls = {
  mouseButtons: MockMouseButtons;
  addEventListener: ReturnType<typeof vi.fn>;
  removeAllEventListeners: ReturnType<typeof vi.fn>;
};

let mockControls: MockControls;
const mockInvalidate = vi.fn();

vi.mock("@react-three/fiber", () => ({
  useThree: () => ({
    invalidate: mockInvalidate,
    controls: mockControls,
  }),
}));

vi.mock("@react-three/drei/core/CameraControls", () => ({
  CameraControls: () => null,
}));

vi.mock("@react-three/drei/core/GizmoHelper", () => ({
  GizmoHelper: ({ children }: { children?: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
}));

vi.mock("@react-three/drei/core/GizmoViewport", () => ({
  GizmoViewport: () => null,
}));

import Controls from "@/components/3d/canvas/Controls";

function makeMockControls(): MockControls {
  return {
    mouseButtons: {
      left: ACTION_ROTATE,
      middle: 0,
      right: ACTION_TRUCK,
      wheel: 0,
    },
    addEventListener: vi.fn(),
    removeAllEventListeners: vi.fn(),
  };
}

describe("Controls — Shift+left-drag pan (BUG-FIX-69)", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("T1: keydown(Shift) swaps mouseButtons.left to ACTION.TRUCK", () => {
    mockControls = makeMockControls();
    render(<Controls />);

    expect(mockControls.mouseButtons.left).toBe(ACTION_ROTATE);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));

    expect(mockControls.mouseButtons.left).toBe(ACTION_TRUCK);
    expect(mockControls.mouseButtons.right).toBe(ACTION_TRUCK);
  });

  it("T2: keyup(Shift) restores mouseButtons.left to original ACTION.ROTATE", () => {
    mockControls = makeMockControls();
    render(<Controls />);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    expect(mockControls.mouseButtons.left).toBe(ACTION_TRUCK);

    window.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift" }));
    expect(mockControls.mouseButtons.left).toBe(ACTION_ROTATE);
  });

  it("T3: cleanup on unmount removes listeners and restores left button", () => {
    mockControls = makeMockControls();
    const { unmount } = render(<Controls />);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    expect(mockControls.mouseButtons.left).toBe(ACTION_TRUCK);

    expect(() => unmount()).not.toThrow();
    expect(mockControls.mouseButtons.left).toBe(ACTION_ROTATE);

    expect(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    }).not.toThrow();
    expect(mockControls.mouseButtons.left).toBe(ACTION_ROTATE);
  });
});

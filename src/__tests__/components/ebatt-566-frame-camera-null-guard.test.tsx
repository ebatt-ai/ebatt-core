// @vitest-environment jsdom
/**
 * #566 — FrameSpatialScene / FrameBatterySystem must not deref a null
 * `state.controls`.
 *
 * r3f registers CameraControls into its store AFTER the first commit, so the
 * camera-positioning effect runs once while `state.controls` is still null.
 * Both components previously asserted it away (`state.controls! as
 * CameraControls`) and called `controls.setLookAt(...)` on null, throwing
 * inside an un-awaited async function — an unhandled rejection on every
 * scene mount in production.
 *
 * The discriminating assertion is the REJECTION, not the spy. Pre-fix the
 * deref throws before `setLookAt` is reached, so "setLookAt was not called"
 * holds in both the broken and fixed versions and proves nothing. Only
 * "nothing rejected" separates them.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, cleanup, act } from "@testing-library/react";
import React from "react";

const three = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock("@react-three/fiber", () => ({
  useThree: (selector?: (s: Record<string, unknown>) => unknown) =>
    selector ? selector(three.state) : three.state,
  extend: vi.fn(),
}));

import FrameSpatialScene from "@/components/3d/canvas/FrameSpatialScene";
import FrameBatterySystem from "@/components/3d/canvas/FrameBatterySystem";
import type { BatterySystemData } from "@/lib/3d/battery-system-schema";

const ROOM = { length: 5, width: 4, height: 3 };

const SYSTEM = {
  layout: {
    total_system_width: 0.6,
    total_system_height: 0.6,
    total_system_depth: 0.4,
  },
} as unknown as BatterySystemData;

/** Capture unhandled rejections for the duration of one assertion. */
async function rejectionsDuring(fn: () => void): Promise<unknown[]> {
  const seen: unknown[] = [];
  const onNode = (r: unknown): void => {
    seen.push(r);
  };
  process.on("unhandledRejection", onNode);
  try {
    fn();
    // let the async effect body reach its first await / throw
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    await new Promise((r) => setImmediate(r));
  } finally {
    process.off("unhandledRejection", onNode);
  }
  return seen;
}

describe("#566 camera-positioning null guard", () => {
  beforeEach(() => {
    three.state = {};
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("FrameSpatialScene does not reject when controls are still null", async () => {
    three.state = { controls: null };
    const rejections = await rejectionsDuring(() => {
      render(<FrameSpatialScene room={ROOM} />);
    });
    expect(rejections).toEqual([]);
  });

  it("FrameBatterySystem does not reject when controls are still null", async () => {
    three.state = { controls: null };
    const rejections = await rejectionsDuring(() => {
      render(<FrameBatterySystem data={SYSTEM} />);
    });
    expect(rejections).toEqual([]);
  });

  it("FrameSpatialScene positions the camera once controls register", async () => {
    const setLookAt = vi.fn().mockResolvedValue(undefined);
    three.state = { controls: { setLookAt } };
    await act(async () => {
      render(<FrameSpatialScene room={ROOM} />);
    });
    expect(setLookAt).toHaveBeenCalledTimes(1);
    // isometric-like framing: above and back, looking at 30% of room height
    expect(setLookAt).toHaveBeenCalledWith(4, 6, 3.2, 0, 0.8999999999999999, 0, true);
  });

  it("FrameBatterySystem positions the camera once controls register", async () => {
    const setLookAt = vi.fn().mockResolvedValue(undefined);
    three.state = { controls: { setLookAt } };
    await act(async () => {
      render(<FrameBatterySystem data={SYSTEM} />);
    });
    expect(setLookAt).toHaveBeenCalledTimes(1);
  });
});

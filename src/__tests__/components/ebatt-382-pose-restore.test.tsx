// @vitest-environment jsdom
/**
 * EBATT-382 Sprint 3 (arm `R-roundtrip`) — pose-restore round-trip contract.
 *
 * T10 pins `setCameraPose`'s new boolean return; T11/T12 pin the controls-ready
 * bounded retry that consumes it; T14 is the non-regression guard for the
 * orthographic origin (spec §2.2 — that path must stay unmoved).
 * T13 is deliberately absent: it belongs to arms L/G, which did not fire.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import React from "react";

import type { CameraPose, SceneControllerHandle } from "@/components/3d/canvas/SceneController";
import type { SceneData } from "@/lib/3d/spatial-bridge";

// `SceneController` selects each field individually (`useThree((s) => s.controls)`),
// so the stub must APPLY the selector — a bare `() => ({})` yields undefined fields.
const three = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children }: { children?: React.ReactNode }) =>
    React.createElement("div", { "data-testid": "canvas-stub" }, children),
  useThree: (selector?: (s: Record<string, unknown>) => unknown) =>
    selector ? selector(three.state) : three.state,
  extend: vi.fn(),
}));

// The World stub is how T11/T12/T14 reach `BatterySceneCanvas`'s private
// `controllerRef` (it is a local useRef): assign the fake handle it is threaded.
const worldSpy = vi.hoisted(() => ({
  handle: null as SceneControllerHandle | null,
}));
vi.mock("@/components/3d/canvas/World", () => ({
  default: (props: { controllerRef: { current: SceneControllerHandle | null } }) => {
    props.controllerRef.current = worldSpy.handle;
    return null;
  },
}));

vi.mock("@/lib/3d/extends", () => ({}));
vi.mock("@/lib/3d/screenshot", () => ({ captureScreenshot: vi.fn() }));
vi.mock("@/lib/3d/gltf-exporter", () => ({ exportSceneToGLB: vi.fn() }));

vi.mock("lucide-react", () => {
  const stub = (name: string) => (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": `icon-${name}`, ...props });
  return {
    Camera: stub("Camera"),
    Ruler: stub("Ruler"),
    RulerDimensionLine: stub("RulerDimensionLine"),
    Eraser: stub("Eraser"),
    Footprints: stub("Footprints"),
    Scissors: stub("Scissors"),
    Sparkles: stub("Sparkles"),
    Download: stub("Download"),
    Loader2: stub("Loader2"),
  };
});

import SceneController from "@/components/3d/canvas/SceneController";
import BatterySceneCanvas, { type CameraType } from "@/components/3d/BatterySceneCanvas";

const POSE: CameraPose = { position: [1, 2, 3], target: [4, 5, 6] };

const fixtureScene = {
  room: { length: 6, width: 4, height: 3 },
  cabinets: [],
  bestCandidateId: "test",
  roomAnalysis: {} as never,
} as unknown as SceneData;

// Deterministic rAF: the repo's only existing idiom flushes one REAL frame, which
// cannot drive a 12-frame bounded retry without wall-clock dependence.
let frames = new Map<number, FrameRequestCallback>();
let nextFrameId = 0;
const rafSpy = vi.fn((cb: FrameRequestCallback) => {
  frames.set(++nextFrameId, cb);
  return nextFrameId;
});
const cafSpy = vi.fn((id: number) => {
  frames.delete(id);
});

function flushFrame(): void {
  const due = [...frames.values()];
  frames.clear();
  act(() => {
    due.forEach((cb) => cb(0));
  });
}

function makeHandle(
  over: Partial<SceneControllerHandle> = {},
): SceneControllerHandle {
  return {
    applyPreset: vi.fn(),
    takeScreenshot: vi.fn(),
    exportScene: vi.fn().mockResolvedValue(undefined),
    getCameraPose: vi.fn(() => POSE),
    setCameraPose: vi.fn(() => true),
    ...over,
  };
}

/** Mounts the canvas and drives a full enter→exit cycle through the real toggle. */
function renderRestoreCycle(cameraType: CameraType) {
  const tree = (walkthroughActive: boolean) => (
    <BatterySceneCanvas
      sceneData={fixtureScene}
      cameraType={cameraType}
      activePreset={null}
      onPresetSelect={vi.fn()}
      onToggleWalkthrough={vi.fn()}
      walkthroughActive={walkthroughActive}
    />
  );
  const view = render(tree(false));
  // Entry MUST go through handleToggleWalkthrough — that is the only writer of
  // savedPoseRef. The parent's walkthroughActive flip is simulated by rerender.
  fireEvent.click(screen.getByTestId("walkthrough-toggle"));
  view.rerender(tree(true));
  view.rerender(tree(false));
  return view;
}

describe("EBATT-382 Sprint 3 — pose restore (arm R-roundtrip)", () => {
  beforeEach(() => {
    frames = new Map();
    nextFrameId = 0;
    three.state = {};
    worldSpy.handle = null;
    vi.stubGlobal("requestAnimationFrame", rafSpy);
    vi.stubGlobal("cancelAnimationFrame", cafSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    cleanup();
    vi.clearAllMocks();
  });

  it("T10 setCameraPose returns false and calls nothing when controls are null; true + setLookAt(…,false) + invalidate when present", () => {
    const invalidate = vi.fn();
    const setLookAt = vi.fn();
    const ref: { current: SceneControllerHandle | null } = { current: null };

    three.state = { controls: null, gl: {}, camera: {}, scene: {}, invalidate };
    render(<SceneController controllerRef={ref} bounds={null} />);
    expect(ref.current?.setCameraPose(POSE)).toBe(false);
    expect(setLookAt).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();

    cleanup();
    three.state = { controls: { setLookAt }, gl: {}, camera: {}, scene: {}, invalidate };
    render(<SceneController controllerRef={ref} bounds={null} />);
    expect(ref.current?.setCameraPose(POSE)).toBe(true);
    expect(setLookAt).toHaveBeenCalledTimes(1);
    // The trailing `false` is D1's no-transition flag — the restore must land instantly.
    expect(setLookAt).toHaveBeenCalledWith(1, 2, 3, 4, 5, 6, false);
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it("T11 the restore retries across frames and stops at the first true", () => {
    const setCameraPose = vi
      .fn<(pose: CameraPose) => boolean>()
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(false)
      .mockReturnValue(true);
    worldSpy.handle = makeHandle({ setCameraPose });

    renderRestoreCycle("perspective");
    flushFrame();
    flushFrame();
    flushFrame();

    expect(setCameraPose).toHaveBeenCalledTimes(3);
    expect(setCameraPose).toHaveBeenCalledWith(POSE);
    expect(frames.size).toBe(0); // no fourth frame scheduled after the true
  });

  it("T12 the retry is bounded by POSE_RESTORE_MAX_FRAMES and cancels on unmount", () => {
    const setCameraPose = vi.fn<(pose: CameraPose) => boolean>(() => false);
    worldSpy.handle = makeHandle({ setCameraPose });

    renderRestoreCycle("perspective");
    for (let i = 0; i < 12; i++) flushFrame();

    expect(setCameraPose).toHaveBeenCalledTimes(12);
    expect(frames.size).toBe(0); // bound holds — no 13th frame

    // Unmount mid-retry cancels the LATEST scheduled frame, not the first.
    cleanup();
    cafSpy.mockClear();
    const second = renderRestoreCycle("perspective");
    flushFrame();
    const outstanding = [...frames.keys()];
    expect(outstanding).toHaveLength(1);
    second.unmount();
    expect(cafSpy).toHaveBeenCalledWith(outstanding[0]);
  });

  it("T14 an orthographic origin still saves null and performs no restore", () => {
    const getCameraPose = vi.fn(() => POSE);
    const setCameraPose = vi.fn<(pose: CameraPose) => boolean>(() => true);
    worldSpy.handle = makeHandle({ getCameraPose, setCameraPose });

    renderRestoreCycle("orthographic");

    expect(getCameraPose).not.toHaveBeenCalled();
    expect(setCameraPose).not.toHaveBeenCalled();
    expect(rafSpy).not.toHaveBeenCalled();
  });
});

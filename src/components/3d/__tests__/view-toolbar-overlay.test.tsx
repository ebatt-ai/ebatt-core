// @vitest-environment jsdom
/**
 * BUG-FIX-144 — Floating toolbar moves OFF screen when zooming.
 *
 * Root cause: ViewToolbar was rendered inside the R3F <Canvas> via drei <Html
 * fullscreen>. drei's <Html> outer wrapper is positioned via a transform
 * derived from the parent group's projected world position; as the camera
 * zooms/pans the wrapper drifts on screen, dragging the toolbar with it.
 *
 * Fix: render the toolbar as a plain HTML overlay anchored to a
 * position:relative wrapper around <Canvas>. This regression test asserts the
 * structural fix — the toolbar is OUTSIDE the Canvas subtree.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import {
  CAMERA_PRESETS,
  type CameraPreset,
} from "@/lib/3d/camera-presets";
import { QUALITY_MODE_STORAGE_KEY } from "@/lib/3d/quality-mode";

vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children }: { children?: React.ReactNode }) =>
    React.createElement(
      "div",
      { "data-testid": "canvas-stub" },
      children,
    ),
  useThree: () => ({}),
  extend: vi.fn(),
}));

// Stub the entire World subtree — its descendants pull in three.js / drei.
// The structural assertions only care about the toolbar/export overlays
// being SIBLINGS of the Canvas, which is independent of what the Canvas
// children actually render.
// EBATT-310 D4: the stub RECORDS the props BatterySceneCanvas threads to World
// so T20 can drive onMeasurePick imperatively. It still renders null, so the
// structural DOM assertions (T4–T6, T10–T11) are unaffected.
const worldSpy = vi.hoisted(() => ({
  lastProps: {} as Record<string, unknown>,
}));
vi.mock("../canvas/World", () => ({
  default: (props: Record<string, unknown>) => {
    worldSpy.lastProps = props;
    return null;
  },
}));

vi.mock("@/lib/3d/extends", () => ({}));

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

import ViewToolbarOverlay from "../ViewToolbarOverlay";
import BatterySceneCanvas from "../BatterySceneCanvas";
import type { SceneControllerHandle } from "../canvas/SceneController";
import type { SceneData } from "@/lib/3d/spatial-bridge";

function makeController(): SceneControllerHandle {
  return {
    applyPreset: vi.fn(),
    takeScreenshot: vi.fn(),
    exportScene: vi.fn().mockResolvedValue(undefined),
    getCameraPose: vi.fn(() => null),
    setCameraPose: vi.fn(() => true),
  };
}

const fixtureScene = {
  room: { length: 6, width: 4, height: 3 },
  cabinets: [],
  bestCandidateId: "test",
  roomAnalysis: {} as never,
} as unknown as SceneData;

describe("ViewToolbarOverlay (BUG-FIX-144)", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    localStorage.removeItem(QUALITY_MODE_STORAGE_KEY);
  });

  it("T1 styling: outer container is absolute-positioned at top:16, right:16 with high z-index", () => {
    const controllerRef = { current: makeController() };
    render(
      <ViewToolbarOverlay
        controllerRef={controllerRef}
        activePreset={null}
        onPresetSelect={vi.fn()}
      />,
    );

    const toolbar = screen.getByTestId("view-toolbar") as HTMLElement;
    expect(toolbar.style.position).toBe("absolute");
    expect(toolbar.style.top).toBe("16px");
    expect(toolbar.style.right).toBe("16px");
    expect(toolbar.style.pointerEvents).toBe("auto");
  });

  it("T2 preset click: invokes onPresetSelect with the matching CameraPreset", () => {
    const controllerRef = { current: makeController() };
    const onPresetSelect = vi.fn<(p: CameraPreset) => void>();
    const planPreset = CAMERA_PRESETS.find((p) => p.name === "plan");
    if (!planPreset) throw new Error("plan preset missing");

    render(
      <ViewToolbarOverlay
        controllerRef={controllerRef}
        activePreset={null}
        onPresetSelect={onPresetSelect}
      />,
    );

    fireEvent.click(screen.getByTitle(/^Plan View/i));

    expect(onPresetSelect).toHaveBeenCalledTimes(1);
    expect(onPresetSelect).toHaveBeenCalledWith(planPreset);
  });

  it("T3 screenshot click: invokes controllerRef.current.takeScreenshot with the active preset name", () => {
    const controller = makeController();
    const controllerRef = { current: controller };
    const activePreset = CAMERA_PRESETS.find((p) => p.name === "front") ?? null;

    render(
      <ViewToolbarOverlay
        controllerRef={controllerRef}
        activePreset={activePreset}
        onPresetSelect={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTitle(/Capture Screenshot/i));

    expect(controller.takeScreenshot).toHaveBeenCalledTimes(1);
    expect(controller.takeScreenshot).toHaveBeenCalledWith("front");
  });

  it("T4 STRUCTURAL: toolbar renders OUTSIDE the Canvas subtree (regression guard)", () => {
    render(
      <BatterySceneCanvas
        sceneData={fixtureScene}
        cameraType="perspective"
        activePreset={null}
        onPresetSelect={vi.fn()}
      />,
    );

    const toolbar = document.querySelector(
      '[data-testid="view-toolbar"]',
    ) as HTMLElement | null;
    expect(toolbar).not.toBeNull();

    // The load-bearing assertion: toolbar must NOT be a descendant of the
    // Canvas subtree. If a future refactor reintroduces <Html> wrapping the
    // toolbar inside the Canvas, this assertion fails and the bug is caught.
    expect(toolbar?.closest('[data-testid="canvas-stub"]')).toBeNull();
  });

  it("T5 STRUCTURAL: export button renders OUTSIDE the Canvas subtree", () => {
    render(
      <BatterySceneCanvas
        sceneData={fixtureScene}
        cameraType="perspective"
        activePreset={null}
        onPresetSelect={vi.fn()}
      />,
    );

    const exportBtn = document.querySelector(
      '[data-testid="export-button"]',
    ) as HTMLElement | null;
    expect(exportBtn).not.toBeNull();
    expect(exportBtn?.closest('[data-testid="canvas-stub"]')).toBeNull();
  });

  it("T6 STRUCTURAL: canvas wrapper is position:relative so absolute overlays anchor to the canvas region", () => {
    const { container } = render(
      <BatterySceneCanvas
        sceneData={fixtureScene}
        cameraType="perspective"
        activePreset={null}
        onPresetSelect={vi.fn()}
      />,
    );

    const wrapper = container.firstElementChild as HTMLElement | null;
    expect(wrapper).not.toBeNull();
    expect(wrapper?.className).toContain("relative");
  });

  // Render helper for the quality-toggle cases (T7–T9) — same factory idiom
  // as makeController; T1–T6 predate it and keep their inline renders.
  function renderOverlay(
    props: Partial<React.ComponentProps<typeof ViewToolbarOverlay>> = {},
  ): void {
    render(
      <ViewToolbarOverlay
        controllerRef={{ current: makeController() }}
        activePreset={null}
        onPresetSelect={vi.fn()}
        {...props}
      />,
    );
  }

  it("T7 quality toggle: ABSENT when onToggleQuality is not provided", () => {
    renderOverlay();
    expect(screen.queryByTestId("quality-toggle")).toBeNull();
  });

  it("T8 quality toggle engineering state: unpressed, inactive styling, offers Presentation; click fires handler once", () => {
    const onToggleQuality = vi.fn();
    renderOverlay({ qualityMode: "engineering", onToggleQuality });

    const toggle = screen.getByTestId("quality-toggle");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle.className).not.toContain("bg-purple-600");
    expect(toggle).toHaveAttribute("title", "Presentation quality");

    fireEvent.click(toggle);
    expect(onToggleQuality).toHaveBeenCalledTimes(1);
  });

  it("T9 quality toggle presentation state: pressed, purple active styling, offers Engineering", () => {
    renderOverlay({ qualityMode: "presentation", onToggleQuality: vi.fn() });

    const toggle = screen.getByTestId("quality-toggle");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(toggle.className).toContain("bg-purple-600 text-white");
    expect(toggle).toHaveAttribute("title", "Engineering quality");
  });

  it("T10 wiring + persistence: BatterySceneCanvas toggle click flips aria-pressed and writes localStorage", () => {
    localStorage.removeItem(QUALITY_MODE_STORAGE_KEY);
    render(
      <BatterySceneCanvas
        sceneData={fixtureScene}
        cameraType="perspective"
        activePreset={null}
        onPresetSelect={vi.fn()}
      />,
    );

    const toggle = screen.getByTestId("quality-toggle");
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(localStorage.getItem(QUALITY_MODE_STORAGE_KEY)).toBe("presentation");
  });

  it("T11 hydration read: a seeded 'presentation' pref is restored on mount", () => {
    localStorage.setItem(QUALITY_MODE_STORAGE_KEY, "presentation");
    render(
      <BatterySceneCanvas
        sceneData={fixtureScene}
        cameraType="perspective"
        activePreset={null}
        onPresetSelect={vi.fn()}
      />,
    );

    expect(screen.getByTestId("quality-toggle")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("T17 measure toggle: ABSENT when onToggleMeasure is not provided (fixture mode unchanged)", () => {
    renderOverlay();
    expect(screen.queryByTestId("measure-toggle")).toBeNull();
  });

  it("T18 measure toggle: aria-pressed/title/amber styling track measureActive; click fires handler once", () => {
    const onToggleMeasure = vi.fn();
    renderOverlay({ onToggleMeasure, measureActive: false });

    const toggle = screen.getByTestId("measure-toggle");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle.className).not.toContain("bg-amber-600");
    expect(toggle).toHaveAttribute("title", "Measure Distance");

    fireEvent.click(toggle);
    expect(onToggleMeasure).toHaveBeenCalledTimes(1);

    cleanup();
    renderOverlay({ onToggleMeasure: vi.fn(), measureActive: true });
    const active = screen.getByTestId("measure-toggle");
    expect(active).toHaveAttribute("aria-pressed", "true");
    expect(active.className).toContain("bg-amber-600 text-white");
    expect(active).toHaveAttribute("title", "Exit Measure Mode (Esc)");
  });

  it("T19 measure clear: hidden at count 0 even with the callback; visible with pluralizing title; click fires handler once", () => {
    const onClearMeasurements = vi.fn();
    renderOverlay({ onClearMeasurements, measurementCount: 0 });
    expect(screen.queryByTestId("measure-clear")).toBeNull();

    cleanup();
    renderOverlay({ onClearMeasurements, measurementCount: 2 });
    const clear = screen.getByTestId("measure-clear");
    expect(clear).toHaveAttribute("title", "Clear 2 measurements");
    fireEvent.click(clear);
    expect(onClearMeasurements).toHaveBeenCalledTimes(1);

    cleanup();
    renderOverlay({ onClearMeasurements: vi.fn(), measurementCount: 1 });
    expect(screen.getByTestId("measure-clear")).toHaveAttribute(
      "title",
      "Clear 1 measurement",
    );
  });

  it("T20 Esc semantics: a pending point cancels without exiting; second Esc exits; Esc is guarded while an input has focus", () => {
    render(
      <BatterySceneCanvas
        sceneData={fixtureScene}
        cameraType="perspective"
        activePreset={null}
        onPresetSelect={vi.fn()}
      />,
    );

    const toggle = screen.getByTestId("measure-toggle");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");

    // Create the pending point through the World-threaded pick callback (D4).
    act(() => {
      (worldSpy.lastProps.onMeasurePick as (p: [number, number, number]) => void)(
        [1, 0, 1],
      );
    });

    // Esc 1: cancels the pending point, mode stays armed.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");

    // Esc 2: exits measure mode.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    // Re-arm; Esc while an INPUT has focus does nothing (guard pinned).
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    input.remove();
  });

  // EBATT-311 Sprint 4 (T21–T25): walk-through toggle, HUD chip, canvas wiring.

  it("T21 walkthrough toggle: ABSENT when onToggleWalkthrough is not provided (fixture mode unchanged)", () => {
    renderOverlay();
    expect(screen.queryByTestId("walkthrough-toggle")).toBeNull();
  });

  it("T22 walkthrough toggle: click fires onToggleWalkthrough exactly once; preset buttons still fire onPresetSelect", () => {
    const onToggleWalkthrough = vi.fn();
    const onPresetSelect = vi.fn();
    renderOverlay({ onToggleWalkthrough, onPresetSelect });

    fireEvent.click(screen.getByTestId("walkthrough-toggle"));
    expect(onToggleWalkthrough).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTitle(/^Plan View/i));
    expect(onPresetSelect).toHaveBeenCalledTimes(1);
  });

  it("T23 walkthrough toggle: aria-pressed/title/violet styling track walkthroughActive", () => {
    renderOverlay({ onToggleWalkthrough: vi.fn(), walkthroughActive: false });

    const toggle = screen.getByTestId("walkthrough-toggle");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle.className).not.toContain("bg-violet-600");
    expect(toggle).toHaveAttribute("title", "Walk-through (WASD + mouse look)");

    cleanup();
    renderOverlay({ onToggleWalkthrough: vi.fn(), walkthroughActive: true });
    const active = screen.getByTestId("walkthrough-toggle");
    expect(active).toHaveAttribute("aria-pressed", "true");
    expect(active.className).toContain("bg-violet-600 text-white");
    expect(active).toHaveAttribute("title", "Exit Walk-through");
  });

  it("T24 canvas wiring: HUD chip + World threading track walkthroughActive; drag disarmed while active (D5b)", () => {
    render(
      <BatterySceneCanvas
        sceneData={fixtureScene}
        cameraType="perspective"
        activePreset={null}
        onPresetSelect={vi.fn()}
        walkthroughActive
        onToggleWalkthrough={vi.fn()}
        onWalkthroughExit={vi.fn()}
        onPlacementCommit={vi.fn()}
      />,
    );

    const hud = screen.getByTestId("walkthrough-hud") as HTMLElement;
    expect(hud.style.pointerEvents).toBe("none");
    expect(hud.textContent).toContain("WASD");
    expect(worldSpy.lastProps.walkthroughActive).toBe(true);
    expect(typeof worldSpy.lastProps.onWalkthroughExit).toBe("function");
    // D5b pin: armed = Boolean(onPlacementCommit) — undefined disarms drag.
    expect(worldSpy.lastProps.onPlacementCommit).toBeUndefined();

    cleanup();
    render(
      <BatterySceneCanvas
        sceneData={fixtureScene}
        cameraType="perspective"
        activePreset={null}
        onPresetSelect={vi.fn()}
        onToggleWalkthrough={vi.fn()}
        onWalkthroughExit={vi.fn()}
        onPlacementCommit={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("walkthrough-hud")).toBeNull();
    expect(screen.getByTestId("walkthrough-toggle")).toBeInTheDocument();
    expect(typeof worldSpy.lastProps.onPlacementCommit).toBe("function");
  });

  it("T25 D5a: clicking the walkthrough toggle exits an armed measure mode", () => {
    render(
      <BatterySceneCanvas
        sceneData={fixtureScene}
        cameraType="perspective"
        activePreset={null}
        onPresetSelect={vi.fn()}
        onToggleWalkthrough={vi.fn()}
        onWalkthroughExit={vi.fn()}
      />,
    );

    const measure = screen.getByTestId("measure-toggle");
    fireEvent.click(measure);
    expect(measure).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByTestId("walkthrough-toggle"));
    expect(measure).toHaveAttribute("aria-pressed", "false");
  });
});

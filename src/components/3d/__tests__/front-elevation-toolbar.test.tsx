// @vitest-environment jsdom
/**
 * EBATT-597 Sprint 5 — Front elevation reaches the toolbar (spec §4.9, §5 Sprint 5).
 *
 * ViewToolbarOverlay renders the `presets` it is given (default CAMERA_PRESETS);
 * BatterySceneCanvas passes presetsFor(sceneBoundsFor(sceneData)), so only a
 * scene holding an equipment rack offers "Front elevation". Stage frames the
 * rack via sceneBoundsFor and lifts the ortho zoom ceiling for it.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import {
  CAMERA_PRESETS,
  FRONT_ELEVATION_PRESET,
  presetsFor,
  type CameraPreset,
  type SceneFocus,
} from "@/lib/3d/camera-presets";
import type { SceneData } from "@/lib/3d/spatial-bridge";

// Same mock set as view-toolbar-overlay.test.tsx (its helpers are not exported).
vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children }: { children?: React.ReactNode }) =>
    React.createElement("div", { "data-testid": "canvas-stub" }, children),
  useThree: () => ({}),
  extend: vi.fn(),
}));
vi.mock("../canvas/World", () => ({ default: () => null }));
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

const FRONT_ELEVATION_TITLE = "Front elevation View (Orthographic)";
/** EBATT-609: Rack 3D is perspective, so its title has no "(Orthographic)" suffix. */
const RACK_3D_TITLE = "Rack 3D View";
const focus: SceneFocus = { center: [1, 1.59, 0], widthM: 0.6, heightM: 0.58, depthM: 0.45, rotation: 0 };
const room = { length: 8, width: 6, height: 3 };

/** Preset buttons are titled "<label> View" / "<label> View (Orthographic)" ("Enable Section View" is not one). */
function presetButtons(): HTMLElement[] {
  return screen
    .getAllByRole("button")
    .filter((b) => [`${b.textContent} View`, `${b.textContent} View (Orthographic)`].includes(b.title));
}

function controllerRef(): { current: null } {
  return { current: null };
}

function scene(cabinets: unknown[]): SceneData {
  return { room, cabinets, bestCandidateId: "test", roomAnalysis: {} } as unknown as SceneData;
}

/** Minimal equipment-rack unit: sceneBoundsFor reads kind, elevation, position, rotation only. */
const rackUnit = {
  id: "rack-1",
  kind: "equipmentRack",
  position: { x: 1, y: 1.3, z: 0 },
  rotation: 0,
  elevation: { widthM: 0.6, heightM: 0.58, depthM: 0.45 },
};

function source(path: string): string {
  return readFileSync(resolve(process.cwd(), path), "utf8");
}

describe("EBATT-597 Front elevation toolbar wiring", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("should render the five room presets and no Front elevation when no presets prop is passed", () => {
    render(<ViewToolbarOverlay controllerRef={controllerRef()} onPresetSelect={vi.fn()} />);

    const buttons = presetButtons();
    expect(buttons).toHaveLength(5);
    expect(buttons.map((b) => b.textContent)).toEqual(CAMERA_PRESETS.map((p) => p.label));
    expect(screen.queryByTitle(FRONT_ELEVATION_TITLE)).toBeNull();
  });

  it("should offer Front elevation and select the preset by identity when the bounds carry a focus", () => {
    const onPresetSelect = vi.fn<(p: CameraPreset) => void>();
    render(
      <ViewToolbarOverlay
        controllerRef={controllerRef()}
        onPresetSelect={onPresetSelect}
        presets={presetsFor({ ...room, focus })}
      />,
    );

    expect(presetButtons()).toHaveLength(7);
    fireEvent.click(screen.getByTitle(FRONT_ELEVATION_TITLE));
    expect(onPresetSelect).toHaveBeenCalledTimes(1);
    expect(onPresetSelect.mock.calls[0][0]).toBe(FRONT_ELEVATION_PRESET);
  });

  it("should return CAMERA_PRESETS itself when there is no rack to frame", () => {
    expect(presetsFor(null)).toBe(CAMERA_PRESETS);
    expect(presetsFor(room)).toBe(CAMERA_PRESETS);
  });

  it("should wire Stage, BatterySceneCanvas and the snapshot config as §4.9 / D16 specify", () => {
    const stage = source("src/components/3d/canvas/Stage.tsx");
    expect(stage).toContain("sceneBoundsFor(sceneData)");
    expect(stage).toContain("FRONT_ELEVATION_MAX_ZOOM");
    expect(source("src/components/3d/BatterySceneCanvas.tsx")).toContain("presets={toolbarPresets}");

    const config = source("playwright.snapshots.config.ts");
    expect(config).not.toContain("maxDiffPixels: 0");
    expect(config).toContain('outputDir: "test-results-snapshots"');
    expect(config).toContain("SNAPSHOT_PORT");
  });

  it("should show Front elevation in BatterySceneCanvas only for a scene holding an equipment rack", () => {
    const props = { cameraType: "perspective" as const, activePreset: null, onPresetSelect: vi.fn() };
    const { rerender } = render(<BatterySceneCanvas sceneData={scene([rackUnit])} {...props} />);
    expect(screen.getByTitle(FRONT_ELEVATION_TITLE)).toBeInTheDocument();
    expect(screen.getByTitle(RACK_3D_TITLE)).toBeInTheDocument();
    expect(presetButtons()).toHaveLength(7);

    rerender(<BatterySceneCanvas sceneData={scene([])} {...props} />);
    expect(screen.queryByTitle(FRONT_ELEVATION_TITLE)).toBeNull();
    expect(screen.queryByTitle(RACK_3D_TITLE)).toBeNull();
    expect(presetButtons()).toHaveLength(5);
  });
});

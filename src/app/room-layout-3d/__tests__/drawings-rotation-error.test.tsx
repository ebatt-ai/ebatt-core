// @vitest-environment jsdom
/**
 * EBATT-767 (OD-3) Sprint 1 — the Studio's drawings slot shows the unsupported-rotation error (cases 10–11).
 *
 * Harness copied from auto-update-toggle.test.tsx (copied, NOT imported — importing another test module executes
 * its suites): the hook module is a recorder that drives commits the way the real hook does, and DrawingsPanel is a
 * prop recorder. sceneToRoomPlan is identity-mocked, except that a scene marked `turned` throws the real
 * UnsupportedRotationError (the factory imports it, so the component's `instanceof` sees the same class).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import type { SceneData } from "@/lib/3d/spatial-bridge";
import type { useLayoutGeneration as UseLayoutGenerationFn } from "../useLayoutGeneration";

type HookParams = Parameters<typeof UseLayoutGenerationFn>[0];

const recorded = vi.hoisted(() => ({
  hookCalls: [] as unknown[],
  drawingsCalls: [] as Array<Record<string, unknown>>,
}));

// EBATT-686 Sprint 4: the studio mounts StandardSystemMatchesCard for a design-mode project; keep
// its GET off this file's fetch stub.
vi.mock("@/lib/dc-systems/matches-client", () => ({
  fetchStandardSystemMatches: vi.fn(async () => ({
    ok: true,
    result: {
      projectId: "p", reason: "no_requirement", requirement: null,
      market: null, totalMatches: 0, matches: [],
    },
  })),
}));
vi.mock("../useLayoutGeneration", () => ({
  useLayoutGeneration: (params: unknown) => {
    recorded.hookCalls.push(params);
    return {
      result: null,
      selectedIndex: 0,
      loading: false,
      error: null,
      handleGenerate: vi.fn(),
      handleResyncTopology: vi.fn(),
      handleCandidateSwitch: vi.fn(),
      regenerating: false,
    };
  },
}));

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    // Non-null project satisfies the DrawingsPanel gate; the pre-seeded vent
    // port keeps the one-time seed effect off the autoPlacePorts path.
    project: {
      id: "p1",
      stage: 9,
      stageStatuses: {},
      cabinetPlacements: [],
      ventPorts: [{ id: "port-1", wall: "north", offset: 1, type: "inlet", heightM: 0.3 }],
      roomDimensions: null,
      selectedBattery: null,
      systemVoltageV: null,
      ieee485Result: null,
      h2VentResult: null,
      h2ZoneResult: null,
    },
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    advanceStage: vi.fn(),
  }),
  useActiveProject: () => null,
}));

vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: null, reportResult: vi.fn() }),
}));

vi.mock("../use3DHydration", () => ({ use3DHydration: () => {} }));

vi.mock("@/components/3d/BatterySceneCanvas", () => ({ default: () => null }));

vi.mock("@/lib/wizard/recommendations", () => ({ getNextStepFor: () => null }));

vi.mock("@/components/3d/BomPanel", () => ({ default: () => <div data-testid="bom-panel" /> }));

vi.mock("@/components/3d/DrawingsPanel", () => ({
  default: (props: Record<string, unknown>) => {
    recorded.drawingsCalls.push(props);
    return <div data-testid="drawings-panel" />;
  },
}));

vi.mock("@/lib/3d/scene-to-room-plan", async () => {
  const { UnsupportedRotationError } = await import("@/lib/3d/unit-front");
  return {
    sceneToRoomPlan: (s: { turned?: boolean }) => {
      if (s.turned) throw new UnsupportedRotationError("rack-9", Math.PI);
      return s;
    },
  };
});

import RoomLayout3DClient from "../RoomLayout3DClient";

// Distinct objects satisfying the DrawingsPanel gate (cabinets.length > 0); `turned` drives the mock above.
const turnedScene = { turned: true, cabinets: [{ kind: "cabinet", data: { marker: "T" } }] } as unknown as SceneData;
const plainScene = { cabinets: [{ kind: "cabinet", data: { marker: "P" } }] } as unknown as SceneData;

function lastHookParams(): HookParams {
  return recorded.hookCalls[recorded.hookCalls.length - 1] as HookParams;
}

/** Mirror the real hook's success sequence (useLayoutGeneration.ts L259–260). */
function commitScene(scene: SceneData): void {
  const params = lastHookParams();
  act(() => {
    params.setSceneData(scene);
    params.onSceneCommitted?.(scene, "manual");
  });
}

describe("RoomLayout3DClient — drawings slot and unsupported rotations (EBATT-767)", () => {
  beforeEach(() => {
    localStorage.clear();
    recorded.hookCalls.length = 0;
    recorded.drawingsCalls.length = 0;
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: false })));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("case 10: should show the typed error in place of DrawingsPanel for a half-turned unit", () => {
    render(<RoomLayout3DClient />);
    commitScene(turnedScene);

    const alert = screen.getByTestId("drawings-rotation-error");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert.textContent).toContain("rack-9");
    expect(alert.textContent).toContain("180°");
    expect(screen.queryByTestId("drawings-panel")).toBeNull();
    expect(recorded.drawingsCalls.filter((p) => p.room === turnedScene)).toHaveLength(0);
    expect(recorded.drawingsCalls).toHaveLength(0);
  });

  it("case 11: should render DrawingsPanel with the scene's room by reference and no alert for an unturned unit", async () => {
    render(<RoomLayout3DClient />);
    commitScene(plainScene);

    // EBATT-989 Sprint 2: DrawingsPanel is lazy, so its mount is awaited.
    expect(await screen.findByTestId("drawings-panel")).toBeInTheDocument();
    expect(recorded.drawingsCalls[recorded.drawingsCalls.length - 1].room).toBe(plainScene);
    expect(screen.queryByTestId("drawings-rotation-error")).toBeNull();
  });

  it("should replace the alert with DrawingsPanel once the turned scene is replaced", async () => {
    render(<RoomLayout3DClient />);
    commitScene(turnedScene);
    expect(screen.getByTestId("drawings-rotation-error")).toBeInTheDocument();

    commitScene(plainScene);
    expect(screen.queryByTestId("drawings-rotation-error")).toBeNull();
    // EBATT-989 Sprint 2: the lazy panel mounts after the chunk resolves.
    await screen.findByTestId("drawings-panel");
    expect(recorded.drawingsCalls[recorded.drawingsCalls.length - 1].room).toBe(plainScene);
  });
});

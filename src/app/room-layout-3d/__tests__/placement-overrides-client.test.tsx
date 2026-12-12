// @vitest-environment jsdom
/**
 * EBATT-309 Sprint 5 — Client integration for placement overrides (T17–T21).
 * EBATT-605 T22–T24: the per-mode overrides swap through onModeSwitched.
 * auto-update-toggle harness + plan D6: stable hoisted spies (one patchSpy,
 * one projectHolder — never per-call vi.fn(), so patch assertions are
 * unambiguous and effect deps stay referentially stable); BatterySceneCanvas
 * as a PROP RECORDER (T17 drives the real threaded onPlacementCommit, T21
 * asserts sceneData identity through it); REAL placement-overrides /
 * form-reducer / project-context Zod modules — EMPTY_OVERRIDES identity, the
 * applyOverridesToScene early-return, and hydration parsing are the units
 * under test.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import type { SceneData } from "@/lib/3d/spatial-bridge";
import { EMPTY_OVERRIDES, type PlacementOverrideEntry } from "@/lib/3d/placement-overrides";
import type { useLayoutGeneration as UseLayoutGenerationFn } from "../useLayoutGeneration";

type HookParams = Parameters<typeof UseLayoutGenerationFn>[0];
type CommitFn = (rackId: string, entry: PlacementOverrideEntry) => void;

const recorded = vi.hoisted(() => ({
  hookCalls: [] as unknown[],
  canvasCalls: [] as Array<Record<string, unknown>>,
  patchSpy: vi.fn(),
  projectHolder: { current: null as unknown },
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
    project: recorded.projectHolder.current,
    patchContext: vi.fn(),
    patchContextDebounced: recorded.patchSpy,
    advanceStage: vi.fn(),
  }),
  useActiveProject: () => null,
}));

vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: null, reportResult: vi.fn() }),
}));

vi.mock("../use3DHydration", () => ({ use3DHydration: () => {} }));

vi.mock("@/components/3d/BatterySceneCanvas", () => ({
  default: (props: Record<string, unknown>) => {
    recorded.canvasCalls.push(props);
    return <div data-testid="scene-canvas-mock" />;
  },
}));

vi.mock("@/lib/wizard/recommendations", () => ({ getNextStepFor: () => null }));
vi.mock("@/components/3d/BomPanel", () => ({ default: () => null }));
vi.mock("@/components/3d/DrawingsPanel", () => ({ default: () => null }));
vi.mock("@/lib/3d/scene-to-room-plan", () => ({ sceneToRoomPlan: (s: unknown) => s }));
vi.mock("@/lib/drawings/project-rack", () => ({ rackDrawingInputsFromScene: () => null }));

import RoomLayout3DClient from "../RoomLayout3DClient";

/** Minimal-but-real scene: enough shape for the REAL validateClearances to
 *  run inside the effectiveScene memo when an override matches (plan D6). */
const cab = (rackId: string, x: number, z: number): Record<string, unknown> => ({
  rackId,
  kind: "cabinet",
  position: { x, y: 0, z },
  rotation: 0,
  isCompliant: true,
  violations: [],
  data: { cabinet: { width: 0.6, depth: 0.6, height: 2 } },
});

const scene = {
  room: { length: 10, width: 8, height: 3 },
  cabinets: [cab("rack-1", -2, -1), cab("rack-2", 2, 1)],
} as unknown as SceneData;

/** Base project: the auto-update field set + the Sprint-3 columns. The
 *  pre-seeded vent port keeps the one-time seed effect off autoPlacePorts. */
function baseProject(): Record<string, unknown> {
  return {
    id: "p1", stage: 9, stageStatuses: {}, cabinetPlacements: [],
    ventPorts: [{ id: "port-1", wall: "north", offset: 1, type: "inlet", heightM: 0.3 }],
    roomDimensions: null, selectedBattery: null, systemVoltageV: null,
    ieee485Result: null, h2VentResult: null, h2ZoneResult: null,
    selectedCandidateIndex: null, placementOverrides: undefined,
  };
}

function lastHookParams(): HookParams {
  return recorded.hookCalls[recorded.hookCalls.length - 1] as HookParams;
}

function lastCanvasProps(): Record<string, unknown> {
  return recorded.canvasCalls[recorded.canvasCalls.length - 1];
}

/** Mirror the real hook's success sequence (useLayoutGeneration.ts L259–260). */
function commitScene(s: SceneData, kind: "manual" | "auto"): void {
  const params = lastHookParams();
  act(() => {
    params.setSceneData(s);
    params.onSceneCommitted?.(s, kind);
  });
}

/** The canvas is a next/dynamic ssr:false import — await its real mount (the mock's sentinel). */
async function waitForCanvas(): Promise<void> {
  await screen.findByTestId("scene-canvas-mock");
  expect(recorded.canvasCalls.length).toBeGreaterThan(0);
}

function driveCommit(rackId: string, entry: PlacementOverrideEntry): void {
  act(() => (lastCanvasProps().onPlacementCommit as CommitFn)(rackId, entry));
}

describe("RoomLayout3DClient — placement overrides client integration (EBATT-309 Sprint 5)", () => {
  // #1538: T17 mounts the canvas first, so it alone paid the cold first mount (the
  // next/dynamic import() plus first render) inside findBy's 1000 ms budget (1479 ms
  // under load). Prime it here, outside any test's budget; beforeEach resets recorded.*.
  beforeAll(async () => {
    recorded.projectHolder.current = baseProject();
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: false })));
    render(<RoomLayout3DClient />);
    commitScene(scene, "manual");
    await screen.findByTestId("scene-canvas-mock");
    cleanup();
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    localStorage.clear();
    recorded.hookCalls.length = 0;
    recorded.canvasCalls.length = 0;
    recorded.patchSpy.mockClear();
    recorded.projectHolder.current = baseProject();
    // The client fires a cabinets fetch on mount — a deterministic non-ok stub
    // beats relying on jsdom's relative-URL rejection reaching the .catch.
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: false })));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("T17: committing an override shows the chip (count 1) and fires a versioned patch", async () => {
    render(<RoomLayout3DClient />);
    commitScene(scene, "manual");
    await waitForCanvas();

    driveCommit("rack-1", { x: 1.2, y: 0.9 });

    expect(screen.getByTestId("manual-placements-chip")).toHaveTextContent(
      /1 unit\(s\) manually positioned/,
    );
    expect(recorded.patchSpy).toHaveBeenCalledWith({
      placementOverrides: { version: 1, entries: { "rack-1": { x: 1.2, y: 0.9 } } },
    });
  });

  it("T18: Ctrl+Z after a commit removes the chip and patches placementOverrides: null", async () => {
    render(<RoomLayout3DClient />);
    commitScene(scene, "manual");
    await waitForCanvas();

    driveCommit("rack-1", { x: 1.2, y: 0.9 });
    expect(screen.getByTestId("manual-placements-chip")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "z", ctrlKey: true });

    expect(screen.queryByTestId("manual-placements-chip")).toBeNull();
    expect(recorded.patchSpy).toHaveBeenLastCalledWith({ placementOverrides: null });
  });

  it("T19: hydrating persisted overrides shows the chip WITHOUT firing any patch", () => {
    recorded.projectHolder.current = {
      ...baseProject(),
      placementOverrides: { version: 1, entries: { "rack-1": { x: 1.2, y: 0.9 } } },
    };
    render(<RoomLayout3DClient />);

    expect(screen.getByTestId("manual-placements-chip")).toHaveTextContent(
      /1 unit\(s\) manually positioned/,
    );
    expect(recorded.patchSpy).not.toHaveBeenCalled();
  });

  it("T20: Reset positions clears all overrides in ONE undoable step", async () => {
    render(<RoomLayout3DClient />);
    commitScene(scene, "manual");
    await waitForCanvas();

    driveCommit("rack-1", { x: 1.2, y: 0.9 });
    driveCommit("rack-2", { x: 6.4, y: 5.5 });
    expect(screen.getByTestId("manual-placements-chip")).toHaveTextContent(
      /2 unit\(s\) manually positioned/,
    );

    fireEvent.click(screen.getByRole("button", { name: "Reset positions" }));
    expect(screen.queryByTestId("manual-placements-chip")).toBeNull();
    expect(recorded.patchSpy).toHaveBeenLastCalledWith({ placementOverrides: null });

    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(screen.getByTestId("manual-placements-chip")).toHaveTextContent(
      /2 unit\(s\) manually positioned/,
    );
  });

  it("T21: with zero overrides the canvas receives the identical sceneData object", async () => {
    render(<RoomLayout3DClient />);
    commitScene(scene, "manual");
    await waitForCanvas();

    // Un-dragged: memo + applyOverridesToScene early-return pass scene through by reference.
    expect(lastCanvasProps().sceneData).toBe(scene);

    driveCommit("rack-1", { x: 1.2, y: 0.9 });
    expect(lastCanvasProps().sceneData).not.toBe(scene);

    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(lastCanvasProps().sceneData).toBe(scene);
  });

  it("T22: the hook receives the live overrides and the switch callback", async () => {
    render(<RoomLayout3DClient />);
    expect(lastHookParams().placementOverrides).toBe(EMPTY_OVERRIDES);
    expect(typeof lastHookParams().onModeSwitched).toBe("function");

    commitScene(scene, "manual");
    await waitForCanvas();
    driveCommit("rack-1", { x: 1.2, y: 0.9 });

    expect(lastHookParams().placementOverrides).toEqual({ "rack-1": { x: 1.2, y: 0.9 } });
  });

  it("T23: a clearing switch empties the BOM, resets the chips and sends no overrides PATCH", async () => {
    render(<RoomLayout3DClient />);
    commitScene(scene, "manual");
    await waitForCanvas();
    driveCommit("rack-1", { x: 1.2, y: 0.9 });
    act(() => lastHookParams().patchContextDebounced({ cabinetPlacements: [] }));
    expect(screen.getByTestId("studio-save-chip")).toBeInTheDocument();
    expect(screen.getByTestId("bom-outputs")).toBeInTheDocument();
    expect(screen.getByTestId("manual-placements-chip")).toBeInTheDocument();

    recorded.patchSpy.mockClear();
    act(() => lastHookParams().onModeSwitched?.(null, EMPTY_OVERRIDES));

    expect(screen.queryByTestId("manual-placements-chip")).toBeNull();
    expect(screen.queryByTestId("bom-outputs")).toBeNull();
    expect(screen.queryByTestId("studio-save-chip")).toBeNull();
    expect(
      recorded.patchSpy.mock.calls.every(([p]) => !("placementOverrides" in (p as object))),
    ).toBe(true);
  });

  it("T24: a restoring switch seeds the incoming overrides without a PATCH; null leaves them", async () => {
    render(<RoomLayout3DClient />);
    commitScene(scene, "manual");
    await waitForCanvas();
    recorded.patchSpy.mockClear();

    act(() => lastHookParams().onModeSwitched?.(scene, { "rack-1": { x: 1.2, y: 0.9 } }));
    expect(screen.getByTestId("manual-placements-chip")).toHaveTextContent(
      /1 unit\(s\) manually positioned/,
    );
    expect(recorded.patchSpy).not.toHaveBeenCalled();

    act(() => lastHookParams().onModeSwitched?.(null, null));
    expect(screen.getByTestId("manual-placements-chip")).toBeInTheDocument();
  });
});

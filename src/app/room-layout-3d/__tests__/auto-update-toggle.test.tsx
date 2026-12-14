// @vitest-environment jsdom
/**
 * EBATT-294 Sprint 3 — Auto-update toggle wiring (T12–T15).
 *
 * Harness: full-client jsdom render in the client-backcompat.test.tsx stubbing
 * style. The hook module is mocked with a recorder so tests read the params
 * the client passed (autoUpdate) and drive commits exactly the way the real
 * hook does on success — setSceneData(scene) then onSceneCommitted(scene, kind)
 * (useLayoutGeneration.ts L259–260). BomPanel/DrawingsPanel are prop recorders;
 * sceneToRoomPlan is identity-mocked so T15 can assert the DrawingsPanel room
 * prop IS the live scene by reference. T16 (back-compat markup equality) is the
 * existing client-backcompat.test.tsx, run unmodified.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import type { SceneData } from "@/lib/3d/spatial-bridge";
import type { useLayoutGeneration as UseLayoutGenerationFn } from "../useLayoutGeneration";
import { AUTO_UPDATE_STORAGE_KEY } from "../generation-core";

type HookParams = Parameters<typeof UseLayoutGenerationFn>[0];

const recorded = vi.hoisted(() => ({
  hookCalls: [] as unknown[],
  bomCalls: [] as Array<Record<string, unknown>>,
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

vi.mock("@/components/3d/BomPanel", () => ({
  default: (props: Record<string, unknown>) => {
    recorded.bomCalls.push(props);
    return <div data-testid="bom-panel" />;
  },
}));

vi.mock("@/components/3d/DrawingsPanel", () => ({
  default: (props: Record<string, unknown>) => {
    recorded.drawingsCalls.push(props);
    return <div data-testid="drawings-panel" />;
  },
}));

vi.mock("@/lib/3d/scene-to-room-plan", () => ({
  sceneToRoomPlan: (s: unknown) => s,
}));

import RoomLayout3DClient from "../RoomLayout3DClient";

// Distinct objects satisfying the DrawingsPanel gate (cabinets.length > 0).
const sceneA = { cabinets: [{ kind: "cabinet", data: { marker: "A" } }] } as unknown as SceneData;
const sceneB = { cabinets: [{ kind: "cabinet", data: { marker: "B" } }] } as unknown as SceneData;

function lastHookParams(): HookParams {
  return recorded.hookCalls[recorded.hookCalls.length - 1] as HookParams;
}

function lastBomProps(): Record<string, unknown> {
  return recorded.bomCalls[recorded.bomCalls.length - 1];
}

function lastDrawingsProps(): Record<string, unknown> {
  return recorded.drawingsCalls[recorded.drawingsCalls.length - 1];
}

/** Mirror the real hook's success sequence (useLayoutGeneration.ts L259–260). */
function commitScene(scene: SceneData, kind: "manual" | "auto"): void {
  const params = lastHookParams();
  act(() => {
    params.setSceneData(scene);
    params.onSceneCommitted?.(scene, kind);
  });
}

describe("RoomLayout3DClient — Auto-update toggle (EBATT-294 Sprint 3)", () => {
  beforeEach(() => {
    localStorage.clear();
    recorded.hookCalls.length = 0;
    recorded.bomCalls.length = 0;
    recorded.drawingsCalls.length = 0;
    // The client fires a cabinets fetch on mount — a deterministic non-ok stub
    // beats relying on jsdom's relative-URL rejection reaching the .catch.
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: false })));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("T12: defaults OFF — switch aria-checked=false, hook receives autoUpdate: false", () => {
    render(<RoomLayout3DClient />);
    const sw = screen.getByRole("switch", { name: "Auto-update" });
    expect(sw).toHaveAttribute("aria-checked", "false");
    expect(lastHookParams().autoUpdate).toBe(false);
  });

  it("T13: persistence — seeded '1' turns the switch ON; a click writes '0' and the hook re-renders with false", () => {
    localStorage.setItem(AUTO_UPDATE_STORAGE_KEY, "1");
    render(<RoomLayout3DClient />);
    const sw = screen.getByRole("switch", { name: "Auto-update" });
    expect(sw).toHaveAttribute("aria-checked", "true");
    expect(lastHookParams().autoUpdate).toBe(true);

    fireEvent.click(sw);
    expect(localStorage.getItem(AUTO_UPDATE_STORAGE_KEY)).toBe("0");
    expect(sw).toHaveAttribute("aria-checked", "false");
    expect(lastHookParams().autoUpdate).toBe(false);
  });

  it("T14: chip lifecycle — manual commit feeds BOM, auto commit freezes it + shows the chip, refresh syncs", async () => {
    render(<RoomLayout3DClient />);
    commitScene(sceneA, "manual");
    await screen.findByTestId("bom-panel", undefined, { timeout: 5000 });
    expect(lastBomProps().sceneData).toBe(sceneA);
    expect(screen.queryByText(/Layout changed/)).toBeNull();

    commitScene(sceneB, "auto");
    expect(lastBomProps().sceneData).toBe(sceneA); // frozen at last applied
    expect(screen.getByText(/Layout changed/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Refresh outputs" }));
    expect(screen.queryByText(/Layout changed/)).toBeNull();
    expect(lastBomProps().sceneData).toBe(sceneB); // synced to live scene
  });

  it("T15: drawings stay live — after an auto commit DrawingsPanel receives the live scene, not the frozen one", async () => {
    render(<RoomLayout3DClient />);
    commitScene(sceneA, "manual");
    commitScene(sceneB, "auto");
    // EBATT-989 Sprint 2: DrawingsPanel is lazy, so its mount is awaited.
    await screen.findByTestId("drawings-panel");
    // sceneToRoomPlan is identity-mocked, so room IS the live scene object.
    expect(lastDrawingsProps().room).toBe(sceneB);
    expect(lastDrawingsProps().systemData).toBe(sceneB.cabinets[0].data);
  });
});

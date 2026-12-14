// @vitest-environment jsdom
/**
 * EBATT-813 Sprint 2 — the studio seed, the reseed and the commit clamp (A1/A2a/A2b/C3).
 *
 * Harness copied from `auto-update-toggle.test.tsx` (copy, never import: importing a test module
 * executes that file's suites). The full client renders with `use3DHydration` stubbed to
 * `() => {}`, so the form keeps INITIAL_FORM (5 × 4 × 3 m) while the project can claim a saved
 * 10 × 8 m room — exactly the render A1 protects: a persisted port must show as stored, never
 * clamped against the stale form. The project context is a mutable holder so each case states its
 * own saved room and persisted ports, and `patchContextDebounced` is assertable.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import type { SceneData } from "@/lib/3d/spatial-bridge";
import type { useLayoutGeneration as UseLayoutGenerationFn } from "../useLayoutGeneration";

type HookParams = Parameters<typeof UseLayoutGenerationFn>[0];

const recorded = vi.hoisted(() => ({
  hookCalls: [] as unknown[],
}));

const h = vi.hoisted(() => ({
  project: null as null | Record<string, unknown>,
  patchContextDebounced: vi.fn(),
}));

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
    project: h.project,
    patchContext: vi.fn(),
    patchContextDebounced: h.patchContextDebounced,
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
  default: () => <div data-testid="drawings-panel" />,
}));

vi.mock("@/lib/3d/scene-to-room-plan", () => ({
  sceneToRoomPlan: (s: unknown) => s,
}));

import RoomLayout3DClient from "../RoomLayout3DClient";

/** The scene the harness commits for C3; deliberately carries no `room`, so commitPorts falls back
 *  to the seed room (the path under test). */
const sceneA = { cabinets: [{ kind: "cabinet", data: { marker: "A" } }] } as unknown as SceneData;

function project(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "p1",
    stage: 9,
    stageStatuses: {},
    cabinetPlacements: [],
    roomDimensions: null,
    ventPorts: [],
    selectedBattery: null,
    systemVoltageV: null,
    ieee485Result: null,
    h2VentResult: null,
    h2ZoneResult: null,
    ...overrides,
  };
}

function lastHookParams(): HookParams {
  return recorded.hookCalls[recorded.hookCalls.length - 1] as HookParams;
}

/** Mirror the real hook's success sequence (useLayoutGeneration.ts L259–260). */
function commitScene(scene: SceneData, kind: "manual" | "auto"): void {
  const params = lastHookParams();
  act(() => {
    params.setSceneData(scene);
    params.onSceneCommitted?.(scene, kind);
  });
}

/** The most recent patch that carried vent ports (other studio effects also patch). */
function lastVentPatch(): Record<string, unknown> | undefined {
  const calls = h.patchContextDebounced.mock.calls as unknown[][];
  for (let i = calls.length - 1; i >= 0; i -= 1) {
    const arg = calls[i][0] as Record<string, unknown> | undefined;
    if (arg && Array.isArray(arg.ventPorts)) return arg;
  }
  return undefined;
}

describe("RoomLayout3DClient — vent seed and commit clamp (EBATT-813 Sprint 2)", () => {
  beforeEach(() => {
    localStorage.clear();
    recorded.hookCalls.length = 0;
    h.patchContextDebounced.mockClear();
    h.project = null;
    // The client fires a cabinets fetch on mount — a deterministic non-ok stub.
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: false })));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("A1: a persisted port on a saved 10 × 8 m room keeps offset === 5 (never clamped on load)", () => {
    h.project = project({
      roomDimensions: { lengthM: 10, widthM: 8, heightM: 3 },
      ventPorts: [{ id: "port-1", wall: "south", offset: 5, type: "inlet", heightM: 0.3 }],
    });
    render(<RoomLayout3DClient />);

    const ports = lastHookParams().ventPorts;
    expect(ports).toHaveLength(1);
    expect(ports[0].offset).toBe(5);
  });

  it("A2a: with nothing persisted the default pair follows the form's 5 × 4 room (2.5 m each)", () => {
    h.project = project({ ventPorts: [], roomDimensions: null });
    render(<RoomLayout3DClient />);

    const ports = lastHookParams().ventPorts;
    expect(ports).toHaveLength(2);
    expect(ports[0].wall).toBe("south");
    expect(ports[0].type).toBe("inlet");
    expect(ports[0].offset).toBeCloseTo(2.5, 10);
    expect(ports[1].wall).toBe("north");
    expect(ports[1].type).toBe("outlet");
    expect(ports[1].offset).toBeCloseTo(2.5, 10);
    expect(ports[0].heightM).toBeCloseTo(0.3, 10);
    expect(ports[1].heightM).toBeCloseTo(2.7, 10);
  });

  it("A2b: the untouched default reseeds when the form's room length changes to 10 m", () => {
    h.project = project({ ventPorts: [], roomDimensions: null });
    render(<RoomLayout3DClient />);
    expect(lastHookParams().ventPorts[0].offset).toBeCloseTo(2.5, 10);

    fireEvent.change(screen.getByTestId("design-room-length"), { target: { value: "10" } });

    const ports = lastHookParams().ventPorts;
    expect(ports[0].offset).toBeCloseTo(5, 10);
    expect(ports[1].offset).toBeCloseTo(5, 10);
  });

  it("C3: typing 5 m on a 5 m wall commits 4.85 to state, to the input and to the debounced patch", async () => {
    h.project = project({
      roomDimensions: { lengthM: 10, widthM: 8, heightM: 3 },
      ventPorts: [{ id: "port-1", wall: "south", offset: 2.5, type: "inlet", heightM: 0.3 }],
    });
    render(<RoomLayout3DClient />);
    commitScene(sceneA, "manual");

    // EBATT-989 Sprint 2: VentPortPanel is lazy, so its input is awaited.
    const input = (await screen.findByLabelText("V1 offset (m)")) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "5" } });

    expect(lastHookParams().ventPorts[0].offset).toBeCloseTo(4.85, 10);
    expect(Number((screen.getByLabelText("V1 offset (m)") as HTMLInputElement).value)).toBeCloseTo(4.85, 10);

    const patch = lastVentPatch();
    expect(patch).toBeDefined();
    const patchedPorts = patch?.ventPorts as Array<{ offset: number }>;
    expect(patchedPorts[0].offset).toBeCloseTo(4.85, 10);
    expect(patch?.stage).toBe(9);
  });
});

// @vitest-environment jsdom
/**
 * EBATT-989 Sprint 2 — the remaining off-first-view panels mount through
 * StudioLazyPanel with the props the static tags received, and the layout
 * results panel does not mount on first view (operator amendment A3).
 *
 * Harness copied from auto-update-toggle.test.tsx (copied, NOT imported):
 * the heavy hooks are mocked, the moved panels are prop recorders, and
 * sceneToRoomPlan is identity-mocked. The module-level `current` component in
 * createLazyPanel caches after the first load, so each panel's loading line is
 * asserted in the first case that mounts it (case 1 for the vent/drawings
 * pair, case 2 for the results panel, case 5 for the next-step card, case 6
 * for the DC price line).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import type { SceneData } from "@/lib/3d/spatial-bridge";
import type { useLayoutGeneration as UseLayoutGenerationFn } from "../useLayoutGeneration";
import type { DcSendToStudioPayload } from "@/lib/dc-systems/send-to-studio";
import DesignFormPanel, { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";

type HookParams = Parameters<typeof UseLayoutGenerationFn>[0];

const recorded = vi.hoisted(() => ({
  hookCalls: [] as unknown[],
  hookState: {} as Record<string, unknown>,
  ventCalls: [] as Array<Record<string, unknown>>,
  resultsCalls: [] as Array<Record<string, unknown>>,
  drawingsCalls: [] as Array<Record<string, unknown>>,
  nextCalls: [] as Array<Record<string, unknown>>,
  priceCalls: [] as Array<Record<string, unknown>>,
  project: null as Record<string, unknown> | null,
  nextStep: null as { recommendedNext: string; alsoOption: string } | null,
}));

// EBATT-686 Sprint 4: StandardSystemMatchesCard fires a GET on a design-mode project.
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
      ...recorded.hookState,
    };
  },
}));

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: recorded.project,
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

vi.mock("@/lib/wizard/recommendations", () => ({
  getNextStepFor: () => recorded.nextStep,
}));

vi.mock("@/components/3d/BomPanel", () => ({ default: () => <div data-testid="bom-panel" /> }));

vi.mock("../VentPortPanel", () => ({
  default: (props: Record<string, unknown>) => {
    recorded.ventCalls.push(props);
    return <div data-testid="vent-port-panel" />;
  },
}));

vi.mock("../LayoutResultsPanel", () => ({
  default: (props: Record<string, unknown>) => {
    recorded.resultsCalls.push(props);
    return <div data-testid="layout-results-panel" />;
  },
}));

vi.mock("@/components/3d/DrawingsPanel", () => ({
  default: (props: Record<string, unknown>) => {
    recorded.drawingsCalls.push(props);
    return <div data-testid="drawings-panel" />;
  },
}));

vi.mock("@/components/wizard/NextStepCard", () => ({
  default: (props: Record<string, unknown>) => {
    recorded.nextCalls.push(props);
    return <div data-testid="next-step-card" />;
  },
}));

vi.mock("@/components/tools/DcPickPrice", () => ({
  DcPickPrice: (props: Record<string, unknown>) => {
    recorded.priceCalls.push(props);
    return <div data-testid="dc-pick-price" />;
  },
}));

vi.mock("@/lib/3d/scene-to-room-plan", () => ({
  sceneToRoomPlan: (s: unknown) => s,
}));

import RoomLayout3DClient from "../RoomLayout3DClient";

const sceneA = {
  cabinets: [{ kind: "cabinet", data: { marker: "A" } }],
  room: { length: 5, width: 4 },
} as unknown as SceneData;

function baseProject(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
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
    ...overrides,
  };
}

function lastHookParams(): HookParams {
  return recorded.hookCalls[recorded.hookCalls.length - 1] as HookParams;
}

function commitScene(scene: SceneData): void {
  const params = lastHookParams();
  act(() => {
    params.setSceneData(scene);
    params.onSceneCommitted?.(scene, "manual");
  });
}

describe("RoomLayout3DClient — lazy panel mounts (EBATT-989 Sprint 2)", () => {
  beforeEach(() => {
    localStorage.clear();
    recorded.hookCalls.length = 0;
    recorded.hookState = {};
    recorded.ventCalls.length = 0;
    recorded.resultsCalls.length = 0;
    recorded.drawingsCalls.length = 0;
    recorded.nextCalls.length = 0;
    recorded.priceCalls.length = 0;
    recorded.project = baseProject();
    recorded.nextStep = null;
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: false })));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("case 1: vent ports and drawings show a loading line, then mount with their props", async () => {
    render(<RoomLayout3DClient />);
    commitScene(sceneA);

    // The loading lines are the lazy wrappers' first render, in each panel's place.
    expect(screen.getByText("Loading ventilation ports…")).toBeInTheDocument();
    expect(screen.getByText("Loading drawings…")).toBeInTheDocument();

    await screen.findByTestId("vent-port-panel");
    await screen.findByTestId("drawings-panel");

    const vent = recorded.ventCalls[recorded.ventCalls.length - 1];
    expect(vent.ports).toEqual(baseProject().ventPorts);
    expect(vent.placementMode).toBeNull();
    expect(typeof vent.onArm).toBe("function");
    expect(typeof vent.onAutoPlace).toBe("function");
    expect(typeof vent.onUpdate).toBe("function");
    expect(typeof vent.onDelete).toBe("function");
    expect(vent.ventilationFlowM3h).toBeNull();

    const drawings = recorded.drawingsCalls[recorded.drawingsCalls.length - 1];
    expect(drawings.projectId).toBe("p1");
    expect(drawings.systemData).toBe(sceneA.cabinets[0].data);
    expect(drawings.room).toBe(sceneA);
    expect(drawings).toHaveProperty("electrical");
    expect(drawings).toHaveProperty("distribution");
    expect(drawings).toHaveProperty("issueDate");
  });

  it("case 2: layout results show a loading line, then mount with result, index, switch, room and analysis flag", async () => {
    const result = { candidates: [{ id: "c1", arrangement: "row" }] };
    recorded.hookState = { result, selectedIndex: 0 };
    render(<RoomLayout3DClient />);

    expect(screen.getByText("Loading layout results…")).toBeInTheDocument();

    await screen.findByTestId("layout-results-panel");
    const props = recorded.resultsCalls[recorded.resultsCalls.length - 1];
    expect(props.result).toBe(result);
    expect(props.selectedIndex).toBe(0);
    expect(typeof props.onCandidateSwitch).toBe("function");
    expect(props.room).toBeNull();
    expect(props.roomAnalysisHidden).toBe(false);
  });

  it("case 3 (A3): layout results do not mount on first view — no loading line, no panel", () => {
    render(<RoomLayout3DClient />);

    expect(screen.queryByTestId("studio-lazy-loading")).toBeNull();
    expect(screen.queryByTestId("layout-results-panel")).toBeNull();
    expect(recorded.resultsCalls).toHaveLength(0);
  });

  it("case 4: drawings keep receiving the live scene props after the panel has loaded", async () => {
    render(<RoomLayout3DClient />);
    commitScene(sceneA);
    await screen.findByTestId("drawings-panel");

    const drawings = recorded.drawingsCalls[recorded.drawingsCalls.length - 1];
    expect(drawings.projectId).toBe("p1");
    expect(drawings.systemData).toBe(sceneA.cabinets[0].data);
    expect(drawings.room).toBe(sceneA);
  });

  it("case 5: the next-step card shows a loading line, then mounts for a stage-9 project with placements", async () => {
    recorded.project = baseProject({
      cabinetPlacements: [{ x: 1, y: 1, z: 0, rackId: "r", rackIndex: 0, rowIndex: 0 }],
    });
    recorded.nextStep = { recommendedNext: "proPackage", alsoOption: "review" };
    render(<RoomLayout3DClient />);

    expect(screen.getByText("Loading next step…")).toBeInTheDocument();

    await screen.findByTestId("next-step-card");
    const props = recorded.nextCalls[recorded.nextCalls.length - 1];
    expect(props.projectId).toBe("p1");
    expect(props.fromStage).toBe(9);
    expect(props.recommendedNext).toBe("proPackage");
    expect(props.alsoOption).toBe("review");
  });

  it("case 6: the DC price line shows a loading line inside the summary, then mounts with its props", async () => {
    const rec = {
      system: {
        id: 12956, batteryVoltage: 108,
        chargerEnclosureHeightMm: 2100, chargerEnclosureWidthMm: 1800, chargerEnclosureDepthMm: 600,
        batteryEnclosureHeightMm: 2100, batteryEnclosureWidthMm: 1200, batteryEnclosureDepthMm: 600,
        vendorDescription: "Eaton",
      },
      genericSystemId: "GEN-108V-750AH",
      estimatedLandedCost: 40425,
      landedCostCurrency: "AUD",
      typicalHeatLoadW: 1234,
      reviewStatus: "unreviewed",
      dataVintage: "2019-2020",
      priceIndicative: true,
    } as unknown as DcSendToStudioPayload["recommendation"];
    const dcSend: DcSendToStudioPayload = { version: 1, savedAt: 0, choice: "cheapest", recommendation: rec };
    const form: FormState = { ...INITIAL_FORM, designMode: "dc" };

    render(
      <DesignFormPanel
        form={form}
        updateField={vi.fn()}
        setForm={vi.fn()}
        cabinets={[]}
        getSelectedCabinet={() => null}
        effectiveCabinet={null}
        batteryDims={null}
        currentClearances={DEFAULT_CLEARANCES}
        computedSystemVoltage={110}
        loading={false}
        handleGenerate={vi.fn(async () => {})}
        workflowPrePopulated={false}
        dcSend={dcSend}
      />,
    );

    // The summary's plain rows paint before the lazily imported price line.
    expect(screen.getByText("Eaton")).toBeInTheDocument();
    expect(screen.getByText("GEN-108V-750AH")).toBeInTheDocument();
    expect(screen.getByText("Loading price line…")).toBeInTheDocument();

    await screen.findByTestId("dc-pick-price");
    expect(recorded.priceCalls[recorded.priceCalls.length - 1]).toMatchObject({ rec, tone: "studio" });
  });

  it("case 7: no lazy-panel failure is logged while the moved panels load", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<RoomLayout3DClient />);
    commitScene(sceneA);
    await screen.findByTestId("vent-port-panel");
    await screen.findByTestId("drawings-panel");

    const failed = error.mock.calls.filter((call) =>
      call.some((arg) => typeof arg === "string" && arg.includes("studio_lazy_panel_failed")),
    );
    expect(failed).toHaveLength(0);
  });
});

// @vitest-environment jsdom
/**
 * EBATT-223 Sprint 3: stage-advance + NextStepCard hookups for Battery Search,
 * Room Layout 2D, Room Layout 3D, and H₂ Zones.
 *
 * 7 cases per spec §5 Sprint 3:
 *   (a) Battery Search Lock-in: patchContext receives selectedBattery patch
 *       AND advanceStage(5) is called after patchContext resolves.
 *   (b) Room Layout Confirm: patchContext receives roomDimensions+placements
 *       AND advanceStage(9) is called.
 *   (c) Room Layout 3D: project enters with cabinetPlacements set + stage<9 →
 *       advanceStage(9) fires once via the useEffect.
 *   (d) H₂ Zones: after patchContext resolves, advanceStage(9) is called.
 *   (e) advanceStage idempotency: when stage is already 9, advanceStage(9) is
 *       a no-op (no fetch call) — drives the real ProjectContextProvider.
 *   (f) NextStepCard at stage 5 renders Room Layout 2D as primary CTA and
 *       Room Layout 3D as alsoOption (via getNextStepFor).
 *   (g) NextStepCard at stage 9 renders 'Generate Pro Package' as primary CTA.
 *
 * Mock pattern mirrors stage-advance-calc.test.tsx (Sprint 2): small fixtures
 * for the four module wirings, the real provider for the idempotency case.
 */
import * as React from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import {
  ProjectCtx,
  ProjectContextProvider,
  type ProjectContextValue,
} from "@/contexts/ProjectContextProvider";
import type { ProjectContext, ProjectContextPatch } from "@/lib/project-context/types";
import NextStepCard from "@/components/wizard/NextStepCard";
import { getNextStepFor } from "@/lib/wizard/recommendations";
import {
  buildSelectedBatteryPatch,
  buildRoomLayoutPatch,
  buildH2ZonePatch,
} from "@/lib/project-context/calculator-hydrate";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/test",
}));

const PROJECT_ID = "proj-test-223-s3";

function emptyStatuses(): ProjectContext["stageStatuses"] {
  return {
    1: "not-started", 2: "not-started", 3: "not-started", 4: "not-started",
    5: "not-started", 6: "not-started", 7: "not-started", 8: "not-started",
    9: "not-started", 10: "not-started",
  };
}

function fakeProject(overrides: Partial<ProjectContext> = {}): ProjectContext {
  return {
    id: PROJECT_ID,
    userId: "user-1",
    name: "Test Project",
    projectCode: "PRJ-FIXTURE",
    createdAt: "2026-05-04T00:00:00Z",
    updatedAt: "2026-05-04T00:00:00Z",
    archivedAt: null,
    stage: 1,
    stageStatuses: emptyStatuses(),
    projectType: "battery",
    application: null,
    location: { country: null, region: null, lat: null, lng: null, altitudeM: null, seismicZone: null },
    systemVoltageV: null,
    loadProfile: { presetId: null, steps: [] },
    backupTimeMinutes: null,
    temperatureRangeC: null,
    redundancy: null,
    standards: [],
    chemistryPreference: null,
    seismicZone: null,
    ieee485Result: null,
    dcSystemResult: null,
    h2VentResult: null,
    selectedBattery: { batteryId: null, userBatteryId: null, quantity: null, seriesGroups: null, parallelGroups: null },
    shortlistBatteryIds: [],
    riskAssessment: null,
    escalationStatus: null,
    escalationId: null,
    rfqId: null,
    rfqStatus: null,
    manufacturersInvited: [],
    normalisedQuoteIds: [],
    selectedQuoteId: null,
    roomDimensions: { lengthM: null, widthM: null, heightM: null },
    cabinetPlacements: [],
    clearanceValidation: null,
    h2ZoneResult: null,
    layoutArtifacts: {},
    ventPorts: [],
    ventilationResult: null,
    sectorPreset: null,
    selectedCandidateIndex: null,
    placementOverrides: null,
    drawingSet: null,
    documentRegisterId: null,
    designPackageId: null,
    complianceChecklistItems: [],
    hybridTopology: null,
    hybridSimulationId: null,
    hybridOptimisationId: null,
    hybridSelectedDesign: null,
    primaryConversationId: null,
    pinnedArtifactIds: [],
    versionLabel: null,
    parentVersionId: null,
    ...overrides,
  };
}

function envelope<T>(result: T): { success: true; result: T } {
  return { success: true, result };
}

function installFetchStub(initial: ProjectContext): {
  spy: ReturnType<typeof vi.fn>;
  patchBodies: ProjectContextPatch[];
  current: { value: ProjectContext };
} {
  const current = { value: initial };
  const patchBodies: ProjectContextPatch[] = [];
  const spy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "PATCH" && url.includes(`/api/v1/projects/${PROJECT_ID}`)) {
      const body = init?.body ? JSON.parse(String(init.body)) as ProjectContextPatch : {};
      patchBodies.push(body);
      current.value = { ...current.value, ...body } as ProjectContext;
      return new Response(JSON.stringify(envelope({ project: current.value })), { status: 200 });
    }
    if (method === "GET" && url.includes(`/api/v1/projects/${PROJECT_ID}`)) {
      return new Response(JSON.stringify(envelope({ project: current.value })), { status: 200 });
    }
    return new Response("not handled", { status: 404 });
  });
  globalThis.fetch = spy as unknown as typeof fetch;
  return { spy, patchBodies, current };
}

function ProviderConsumer({
  onReady,
}: {
  onReady: (value: ProjectContextValue) => void;
}): React.ReactElement {
  const value = React.useContext(ProjectCtx);
  React.useEffect(() => {
    if (value) onReady(value);
  }, [value, onReady]);
  return <div data-testid="consumer">{value?.project?.stage ?? "—"}</div>;
}

async function mountProviderWith(initial: ProjectContext): Promise<{
  ctx: ProjectContextValue;
  patchBodies: ProjectContextPatch[];
  fetchSpy: ReturnType<typeof vi.fn>;
}> {
  const { spy, patchBodies } = installFetchStub(initial);
  let captured: ProjectContextValue | null = null;
  const onReady = (v: ProjectContextValue): void => { captured = v; };
  await act(async () => {
    render(
      <ProjectContextProvider>
        <button
          data-testid="activate-trigger"
          onClick={() => captured?.activate(PROJECT_ID)}
        >
          activate
        </button>
        <ProviderConsumer onReady={onReady} />
      </ProjectContextProvider>,
    );
  });
  await act(async () => {
    fireEvent.click(screen.getByTestId("activate-trigger"));
  });
  if (!captured) throw new Error("provider value not captured");
  return { ctx: captured, patchBodies, fetchSpy: spy };
}

function MockProjectProvider({
  project,
  patchContext,
  advanceStage,
  patchContextDebounced,
  children,
}: {
  project: ProjectContext | null;
  patchContext: (patch: ProjectContextPatch) => Promise<void>;
  advanceStage: (target: number) => Promise<void>;
  patchContextDebounced?: (patch: ProjectContextPatch) => void;
  children: React.ReactNode;
}): React.ReactElement {
  const value: ProjectContextValue = {
    project,
    status: "ready",
    error: null,
    activate: vi.fn(async () => {}),
    deactivate: vi.fn(),
    patchContext,
    patchContextDebounced: patchContextDebounced ?? vi.fn(),
    advanceStage,
    createProject: vi.fn(async () => project!),
    archiveActive: vi.fn(async () => {}),
    listProjects: vi.fn(async () => []),
  };
  return <ProjectCtx.Provider value={value}>{children}</ProjectCtx.Provider>;
}

// ---------------------------------------------------------------------------
// Battery Search Lock-in fixture — mirrors handleUseInProject.
// ---------------------------------------------------------------------------

function BatterySearchLockInFixture({
  project,
  patchContext,
  advanceStage,
}: {
  project: ProjectContext;
  patchContext: (patch: ProjectContextPatch) => Promise<void>;
  advanceStage: (target: number) => Promise<void>;
}): React.ReactElement {
  const onLockIn = async (): Promise<void> => {
    const patch = buildSelectedBatteryPatch({
      batteryId: "bat-42",
      priorStage: project.stage,
    });
    await patchContext(patch);
    await advanceStage(5);
  };
  return (
    <MockProjectProvider project={project} patchContext={patchContext} advanceStage={advanceStage}>
      <button data-testid="bs-lockin" onClick={() => { void onLockIn(); }}>
        Use in this project
      </button>
    </MockProjectProvider>
  );
}

// ---------------------------------------------------------------------------
// Room Layout Confirm fixture — mirrors handleConfirmLayout.
// ---------------------------------------------------------------------------

function RoomLayoutConfirmFixture({
  project,
  patchContext,
  advanceStage,
}: {
  project: ProjectContext;
  patchContext: (patch: ProjectContextPatch) => Promise<void>;
  advanceStage: (target: number) => Promise<void>;
}): React.ReactElement {
  const onConfirm = async (): Promise<void> => {
    const patch = buildRoomLayoutPatch({
      roomDimensions: { lengthM: 10, widthM: 6, heightM: 3 },
      cabinetPlacements: [{ id: "cab-1", x: 1, y: 1 }],
      clearanceValidation: { isValid: true, violations: [], scores: {}, arrangement: "single_row", rackCount: 1 },
      priorStage: project.stage,
    });
    await patchContext(patch);
    await advanceStage(9);
  };
  return (
    <MockProjectProvider project={project} patchContext={patchContext} advanceStage={advanceStage}>
      <button data-testid="rl-confirm" onClick={() => { void onConfirm(); }}>
        Confirm layout
      </button>
    </MockProjectProvider>
  );
}

// ---------------------------------------------------------------------------
// Room Layout 3D fixture — mirrors the cabinetPlacements useEffect.
// ---------------------------------------------------------------------------

function RoomLayout3DFixture({
  project,
  patchContext,
  advanceStage,
}: {
  project: ProjectContext;
  patchContext: (patch: ProjectContextPatch) => Promise<void>;
  advanceStage: (target: number) => Promise<void>;
}): React.ReactElement {
  React.useEffect(() => {
    if (!project) return;
    const placementsLen = Array.isArray(project.cabinetPlacements)
      ? project.cabinetPlacements.length
      : 0;
    if (placementsLen >= 1 && project.stage < 9) {
      void advanceStage(9);
    }
  }, [project, advanceStage]);
  return (
    <MockProjectProvider project={project} patchContext={patchContext} advanceStage={advanceStage}>
      <div data-testid="rl3d-mounted">stage={project.stage}</div>
    </MockProjectProvider>
  );
}

// ---------------------------------------------------------------------------
// H₂ Zones fixture — mirrors handleCalculate's save block.
// ---------------------------------------------------------------------------

function H2ZonesSaveFixture({
  project,
  patchContext,
  advanceStage,
}: {
  project: ProjectContext;
  patchContext: (patch: ProjectContextPatch) => Promise<void>;
  advanceStage: (target: number) => Promise<void>;
}): React.ReactElement {
  // EBATT-245: buildH2ZonePatch reduces the result to an H2ZoneSummary, so the
  // stub must be a structurally complete H2VisualizationResult (grid included).
  const fullH2Result = {
    grid: {
      rows: 1,
      cols: 1,
      cellSize: 0.5,
      cells: [{ row: 0, col: 0, centerX: 0.25, centerY: 0.25, concentration: 0.2, zone: "safe" }],
      maxConcentration: 0.2,
      minConcentration: 0.2,
    },
    zoneSummary: [{ zone: "safe", cellCount: 1, areaPercent: 100 }],
    isCompliant: true,
    safeAreaPercent: 100,
    dangerAreaPercent: 0,
    recommendations: [],
  };
  const onSave = async (): Promise<void> => {
    await patchContext(
      buildH2ZonePatch({
        h2ZoneResult: fullH2Result,
        priorStage: project.stage,
      }),
    );
    await advanceStage(9);
  };
  return (
    <MockProjectProvider project={project} patchContext={patchContext} advanceStage={advanceStage}>
      <button data-testid="h2-save" onClick={() => { void onSave(); }}>
        Save
      </button>
    </MockProjectProvider>
  );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("EBATT-223 Sprint 3 — module stage-advance + NextStepCard hookups", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it("(a) Battery Search Lock-in calls patchContext({selectedBattery}) then advanceStage(5)", async () => {
    const callOrder: string[] = [];
    const advanceStage = vi.fn(async (_t: number) => { callOrder.push("advance"); });
    const patchContext = vi.fn(async (p: ProjectContextPatch) => {
      if (p.selectedBattery !== undefined) callOrder.push("patch.selectedBattery");
      else callOrder.push("patch.other");
    });
    const project = fakeProject({ stage: 4 });
    render(
      <BatterySearchLockInFixture
        project={project}
        patchContext={patchContext}
        advanceStage={advanceStage}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId("bs-lockin"));
    });
    const calls = patchContext.mock.calls.map((args) => args[0]);
    const sel = calls.find((c) => c.selectedBattery !== undefined);
    expect(sel).toBeDefined();
    expect((sel!.selectedBattery as { batteryId: string }).batteryId).toBe("bat-42");
    expect(advanceStage).toHaveBeenCalledWith(5);
    expect(callOrder.indexOf("patch.selectedBattery")).toBeLessThan(callOrder.indexOf("advance"));
  });

  it("(b) Room Layout Confirm calls patchContext({roomDimensions+placements}) then advanceStage(9)", async () => {
    const callOrder: string[] = [];
    const advanceStage = vi.fn(async (_t: number) => { callOrder.push("advance"); });
    const patchContext = vi.fn(async (p: ProjectContextPatch) => {
      if (p.roomDimensions !== undefined && p.cabinetPlacements !== undefined) {
        callOrder.push("patch.layout");
      } else {
        callOrder.push("patch.other");
      }
    });
    const project = fakeProject({ stage: 5 });
    render(
      <RoomLayoutConfirmFixture
        project={project}
        patchContext={patchContext}
        advanceStage={advanceStage}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId("rl-confirm"));
    });
    const calls = patchContext.mock.calls.map((args) => args[0]);
    const layout = calls.find((c) => c.roomDimensions !== undefined && c.cabinetPlacements !== undefined);
    expect(layout).toBeDefined();
    expect(advanceStage).toHaveBeenCalledWith(9);
    expect(callOrder.indexOf("patch.layout")).toBeLessThan(callOrder.indexOf("advance"));
  });

  it("(c) Room Layout 3D fires advanceStage(9) once via useEffect when placements ≥1 and stage<9", async () => {
    const advanceStage = vi.fn(async (_t: number) => {});
    const patchContext = vi.fn(async () => {});
    const project = fakeProject({
      stage: 5,
      cabinetPlacements: [{ id: "cab-1", x: 0, y: 0 }],
    });
    const { rerender } = render(
      <RoomLayout3DFixture
        project={project}
        patchContext={patchContext}
        advanceStage={advanceStage}
      />,
    );
    expect(advanceStage).toHaveBeenCalledTimes(1);
    expect(advanceStage).toHaveBeenCalledWith(9);

    // Re-rendering with the same project reference should not re-fire because
    // the effect dep didn't change. (If it does, the provider's Math.max
    // early-return idempotency still protects the network round-trip — but
    // the call count is what we assert here.)
    await act(async () => {
      rerender(
        <RoomLayout3DFixture
          project={project}
          patchContext={patchContext}
          advanceStage={advanceStage}
        />,
      );
    });
    expect(advanceStage).toHaveBeenCalledTimes(1);
  });

  it("(d) H₂ Zones save calls patchContext({h2ZoneResult}) then advanceStage(9)", async () => {
    const callOrder: string[] = [];
    const advanceStage = vi.fn(async (_t: number) => { callOrder.push("advance"); });
    const patchContext = vi.fn(async (p: ProjectContextPatch) => {
      if (p.h2ZoneResult !== undefined) callOrder.push("patch.h2ZoneResult");
      else callOrder.push("patch.other");
    });
    const project = fakeProject({ stage: 5 });
    render(
      <H2ZonesSaveFixture
        project={project}
        patchContext={patchContext}
        advanceStage={advanceStage}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId("h2-save"));
    });
    const calls = patchContext.mock.calls.map((args) => args[0]);
    expect(calls.some((c) => c.h2ZoneResult !== undefined)).toBe(true);
    expect(advanceStage).toHaveBeenCalledWith(9);
    expect(callOrder.indexOf("patch.h2ZoneResult")).toBeLessThan(callOrder.indexOf("advance"));
  });

  it("(e) advanceStage(9) is a no-op when local stage is already 9 (no PATCH fired)", async () => {
    const { ctx, patchBodies } = await mountProviderWith(fakeProject({ stage: 9 }));
    await act(async () => {
      await ctx.advanceStage(9);
    });
    const stageBodies = patchBodies.filter((b) => "stage" in b);
    expect(stageBodies).toHaveLength(0);
  });

  it("(f) NextStepCard at stage 5 renders Room Layout 2D as primary CTA + Room Layout 3D as alsoOption", () => {
    const next = getNextStepFor(PROJECT_ID, 5, true, false, true, false, false);
    expect(next).not.toBeNull();
    expect(next!.recommendedNext.title).toBe("Room Layout 2D");
    expect(next!.alsoOption?.title).toBe("Room Layout 3D");
    render(
      <NextStepCard
        projectId={PROJECT_ID}
        fromStage={5}
        recommendedNext={next!.recommendedNext}
        alsoOption={next!.alsoOption}
      />,
    );
    expect(screen.getByText(/Next: Room Layout 2D/)).toBeInTheDocument();
    expect(screen.getByTestId("next-step-also")).toHaveTextContent("Room Layout 3D");
  });

  it("(g) NextStepCard at stage 9 renders 'Generate Pro Package' as primary CTA", () => {
    const next = getNextStepFor(PROJECT_ID, 9, true, false, true, true, true);
    expect(next).not.toBeNull();
    expect(next!.recommendedNext.title).toBe("Generate Pro Package");
    render(
      <NextStepCard
        projectId={PROJECT_ID}
        fromStage={9}
        recommendedNext={next!.recommendedNext}
      />,
    );
    expect(screen.getByText(/Next: Generate Pro Package/)).toBeInTheDocument();
  });
});

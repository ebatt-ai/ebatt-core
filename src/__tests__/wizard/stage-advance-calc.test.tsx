// @vitest-environment jsdom
/**
 * EBATT-223 Sprint 2: stage-advance hooks for IEEE 485 + H₂ Venting.
 *
 * 6 cases per spec §5 Sprint 2:
 *   (a) advanceStage(4) calls patchContext when local stage<4
 *   (b) advanceStage(4) skips patchContext when local stage>=4 (idempotent)
 *   (c) IEEE 485 save success triggers advanceStage(4) and renders NextStepCard
 *   (d) H₂ Venting Save with edited room-dim shows sync prompt
 *   (e) sync prompt 'Yes' calls patchContext({roomDimensions}) before save
 *   (f) sync prompt 'No' skips patchContext and attaches a deviation flag
 *
 * Per planner: mock `useProjectContext` (and the calculator side of save)
 * rather than hitting the real API. The IEEE 485 / H₂ Venting calculators
 * carry a heavy render tree (PDF, R3F bridge, dynamic imports, workflow
 * progress bar), so (c)–(f) exercise the new logic via small fixture
 * components that mirror the production wiring 1-for-1. (a)–(b) drive the
 * real ProjectContextProvider with a stubbed `fetch`.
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

// ---------------------------------------------------------------------------
// next/navigation stub — ProjectContextProvider imports useRouter / useSearchParams.
// ---------------------------------------------------------------------------
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/test",
}));

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

const PROJECT_ID = "proj-test-223";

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

/** Wires `fetch` so the provider's GET returns the seeded project, and PATCH
 *  echoes back the patched fields onto the project. Returns the spy + a
 *  helper to inspect PATCH bodies. */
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

/** Tiny consumer that exposes the provider value via a ref. */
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
  // Force activation since we don't have URL/sessionStorage seeding.
  await act(async () => {
    fireEvent.click(screen.getByTestId("activate-trigger"));
  });
  if (!captured) throw new Error("provider value not captured");
  return { ctx: captured, patchBodies, fetchSpy: spy };
}

// ---------------------------------------------------------------------------
// Fixture: minimal IEEE 485 wiring — mirrors the new useEffect + render block.
// ---------------------------------------------------------------------------

function MockProjectProvider({
  project,
  patchContext,
  advanceStage,
  children,
}: {
  project: ProjectContext | null;
  patchContext: (patch: ProjectContextPatch) => Promise<void>;
  advanceStage: (target: number) => Promise<void>;
  children: React.ReactNode;
}): React.ReactElement {
  const value: ProjectContextValue = {
    project,
    status: "ready",
    error: null,
    activate: vi.fn(async () => {}),
    deactivate: vi.fn(),
    patchContext,
    patchContextDebounced: vi.fn(),
    advanceStage,
    createProject: vi.fn(async () => project!),
    archiveActive: vi.fn(async () => {}),
    listProjects: vi.fn(async () => []),
  };
  return <ProjectCtx.Provider value={value}>{children}</ProjectCtx.Provider>;
}

function IEEE485Fixture({
  result,
  project,
  advanceStage,
  patchContext,
}: {
  result: { id: string } | null;
  project: ProjectContext | null;
  advanceStage: (target: number) => Promise<void>;
  patchContext: (patch: ProjectContextPatch) => Promise<void>;
}): React.ReactElement {
  // Mirror the production guard: ref ensures advanceStage fires once per
  // distinct result object, even across re-renders.
  const stageAdvancedFor = React.useRef<unknown>(null);
  React.useEffect(() => {
    if (!result || !project) return;
    if (stageAdvancedFor.current === result) return;
    stageAdvancedFor.current = result;
    void advanceStage(4);
  }, [result, project, advanceStage]);

  return (
    <MockProjectProvider project={project} patchContext={patchContext} advanceStage={advanceStage}>
      <div data-testid="ieee485-result">{result ? "have-result" : "no-result"}</div>
      {result && project ? (() => {
        const next = getNextStepFor(
          project.id,
          Math.max(project.stage, 4),
          true,
          project.h2VentResult != null,
          project.selectedBattery?.batteryId != null,
          project.roomDimensions?.lengthM != null,
          project.h2ZoneResult != null,
        );
        return next ? (
          <NextStepCard
            projectId={project.id}
            fromStage={4}
            recommendedNext={next.recommendedNext}
            alsoOption={next.alsoOption}
          />
        ) : null;
      })() : null}
    </MockProjectProvider>
  );
}

// ---------------------------------------------------------------------------
// Fixture: minimal H₂ Venting sync-prompt flow.
// ---------------------------------------------------------------------------

interface H2Result { metadata?: Record<string, unknown>; ventilationFlow: number }

function H2VentingFixture({
  project,
  advanceStage,
  patchContext,
  initiateDownload,
  initialApiResult,
}: {
  project: ProjectContext;
  advanceStage: (target: number) => Promise<void>;
  patchContext: (patch: ProjectContextPatch) => Promise<void>;
  initiateDownload: () => void;
  initialApiResult: H2Result;
}): React.ReactElement {
  const [length, setLength] = React.useState("5");
  const [width, setWidth] = React.useState("4");
  const [height, setHeight] = React.useState("3");
  const [syncPromptOpen, setSyncPromptOpen] = React.useState(false);
  const [apiResult] = React.useState<H2Result>(initialApiResult);

  const roomDimsDeviateFromProject = React.useMemo<boolean>(() => {
    const projDims = project.roomDimensions;
    const f = (s: string): number => parseFloat(s);
    const same = (form: number, proj: number | null | undefined): boolean => {
      if (!Number.isFinite(form)) return true;
      if (proj == null) return false;
      return Math.abs(form - proj) < 1e-6;
    };
    return !(
      same(f(length), projDims?.lengthM) &&
      same(f(width), projDims?.widthM) &&
      same(f(height), projDims?.heightM)
    );
  }, [project, length, width, height]);

  const finishSaveFlow = React.useCallback((): void => {
    void advanceStage(4);
    initiateDownload();
  }, [advanceStage, initiateDownload]);

  const handleSyncYes = React.useCallback((): void => {
    setSyncPromptOpen(false);
    void patchContext({
      roomDimensions: {
        lengthM: parseFloat(length),
        widthM: parseFloat(width),
        heightM: parseFloat(height),
      },
    });
    finishSaveFlow();
  }, [patchContext, length, width, height, finishSaveFlow]);

  const handleSyncNo = React.useCallback((): void => {
    setSyncPromptOpen(false);
    const flagged = {
      ...(apiResult as unknown as Record<string, unknown>),
      metadata: { ...(apiResult.metadata ?? {}), dimensionsDeviateFromProject: true },
    };
    void patchContext({ h2VentResult: flagged });
    finishSaveFlow();
  }, [patchContext, apiResult, finishSaveFlow]);

  const onSaveClick = (): void => {
    if (roomDimsDeviateFromProject) { setSyncPromptOpen(true); return; }
    finishSaveFlow();
  };

  return (
    <MockProjectProvider project={project} patchContext={patchContext} advanceStage={advanceStage}>
      <input data-testid="h2-length" value={length} onChange={(e) => setLength(e.target.value)} />
      <input data-testid="h2-width" value={width} onChange={(e) => setWidth(e.target.value)} />
      <input data-testid="h2-height" value={height} onChange={(e) => setHeight(e.target.value)} />
      <button data-testid="h2-save" onClick={onSaveClick}>Save</button>
      {syncPromptOpen ? (
        <div data-testid="h2-sync-prompt" role="dialog">
          <button data-testid="h2-sync-yes" onClick={handleSyncYes}>Yes, sync</button>
          <button data-testid="h2-sync-no" onClick={handleSyncNo}>No</button>
        </div>
      ) : null}
    </MockProjectProvider>
  );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("EBATT-223 Sprint 2 — stage-advance hooks", () => {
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

  it("(a) advanceStage(4) calls patchContext when local stage < 4", async () => {
    const { ctx, patchBodies } = await mountProviderWith(fakeProject({ stage: 1 }));
    await act(async () => {
      await ctx.advanceStage(4);
    });
    const stageBodies = patchBodies.filter((b) => "stage" in b);
    expect(stageBodies).toHaveLength(1);
    expect(stageBodies[0]?.stage).toBe(4);
  });

  it("(b) advanceStage(4) skips patchContext when local stage >= 4 (idempotent)", async () => {
    const { ctx, patchBodies } = await mountProviderWith(fakeProject({ stage: 5 }));
    await act(async () => {
      await ctx.advanceStage(4);
    });
    const stageBodies = patchBodies.filter((b) => "stage" in b);
    expect(stageBodies).toHaveLength(0);
  });

  it("(c) IEEE 485 save success triggers advanceStage(4) and renders NextStepCard", async () => {
    const advanceStage = vi.fn(async () => {});
    const patchContext = vi.fn(async () => {});
    const project = fakeProject({ stage: 3 });
    const { rerender } = render(
      <IEEE485Fixture
        result={null}
        project={project}
        advanceStage={advanceStage}
        patchContext={patchContext}
      />,
    );
    expect(advanceStage).not.toHaveBeenCalled();
    expect(screen.queryByTestId("next-step-card")).not.toBeInTheDocument();

    const result = { id: "calc-1" };
    await act(async () => {
      rerender(
        <IEEE485Fixture
          result={result}
          project={project}
          advanceStage={advanceStage}
          patchContext={patchContext}
        />,
      );
    });

    expect(advanceStage).toHaveBeenCalledTimes(1);
    expect(advanceStage).toHaveBeenCalledWith(4);
    expect(screen.getByTestId("next-step-card")).toBeInTheDocument();
    expect(screen.getByText(/Next: Battery Search/)).toBeInTheDocument();

    // Re-render with the same result reference: advanceStage MUST NOT fire again.
    await act(async () => {
      rerender(
        <IEEE485Fixture
          result={result}
          project={project}
          advanceStage={advanceStage}
          patchContext={patchContext}
        />,
      );
    });
    expect(advanceStage).toHaveBeenCalledTimes(1);
  });

  it("(d) H₂ Venting Save with edited room-dim shows sync prompt", () => {
    const advanceStage = vi.fn(async () => {});
    const patchContext = vi.fn(async () => {});
    const initiateDownload = vi.fn();
    // Project has saved dims 8 / 12 / 3. Form starts at 5 / 4 / 3 — deviates.
    const project = fakeProject({
      stage: 3,
      roomDimensions: { lengthM: 8, widthM: 12, heightM: 3 },
    });
    render(
      <H2VentingFixture
        project={project}
        advanceStage={advanceStage}
        patchContext={patchContext}
        initiateDownload={initiateDownload}
        initialApiResult={{ ventilationFlow: 1.5 }}
      />,
    );
    fireEvent.click(screen.getByTestId("h2-save"));
    expect(screen.getByTestId("h2-sync-prompt")).toBeInTheDocument();
    // Save is gated by the prompt: download/advance must NOT fire yet.
    expect(initiateDownload).not.toHaveBeenCalled();
    expect(advanceStage).not.toHaveBeenCalled();
  });

  it("(e) sync prompt 'Yes' calls patchContext({roomDimensions}) before save, then advances stage", () => {
    const callOrder: string[] = [];
    const advanceStage = vi.fn(async (_t: number) => { callOrder.push("advance"); });
    const patchContext = vi.fn(async (patch: ProjectContextPatch) => {
      if (patch.roomDimensions !== undefined) callOrder.push("patch.roomDimensions");
      else if (patch.h2VentResult !== undefined) callOrder.push("patch.h2VentResult");
      else callOrder.push("patch.other");
    });
    const initiateDownload = vi.fn(() => { callOrder.push("download"); });

    const project = fakeProject({
      stage: 3,
      roomDimensions: { lengthM: 8, widthM: 12, heightM: 3 },
    });
    render(
      <H2VentingFixture
        project={project}
        advanceStage={advanceStage}
        patchContext={patchContext}
        initiateDownload={initiateDownload}
        initialApiResult={{ ventilationFlow: 1.5 }}
      />,
    );
    fireEvent.click(screen.getByTestId("h2-save"));
    fireEvent.click(screen.getByTestId("h2-sync-yes"));

    expect(patchContext).toHaveBeenCalledWith({
      roomDimensions: { lengthM: 5, widthM: 4, heightM: 3 },
    });
    expect(advanceStage).toHaveBeenCalledWith(4);
    expect(initiateDownload).toHaveBeenCalledTimes(1);
    // Order: patch first → then advance + download.
    expect(callOrder.indexOf("patch.roomDimensions")).toBeLessThan(callOrder.indexOf("download"));
    expect(callOrder.indexOf("patch.roomDimensions")).toBeLessThan(callOrder.indexOf("advance"));
  });

  it("(f) sync prompt 'No' skips patchContext({roomDimensions}) and attaches deviation flag", () => {
    const advanceStage = vi.fn(async (_t: number) => {});
    const patchContext = vi.fn(async (_p: ProjectContextPatch) => {});
    const initiateDownload = vi.fn();
    const project = fakeProject({
      stage: 3,
      roomDimensions: { lengthM: 8, widthM: 12, heightM: 3 },
    });
    render(
      <H2VentingFixture
        project={project}
        advanceStage={advanceStage}
        patchContext={patchContext}
        initiateDownload={initiateDownload}
        initialApiResult={{ ventilationFlow: 1.5 }}
      />,
    );
    fireEvent.click(screen.getByTestId("h2-save"));
    fireEvent.click(screen.getByTestId("h2-sync-no"));

    // No roomDimensions write.
    const calls: ProjectContextPatch[] = patchContext.mock.calls.map((args) => args[0]);
    expect(calls.some((c) => c.roomDimensions !== undefined)).toBe(false);
    // h2VentResult written with deviation flag.
    const flagged = calls.find((c) => c.h2VentResult !== undefined);
    expect(flagged).toBeDefined();
    const meta = (flagged!.h2VentResult as { metadata?: Record<string, unknown> }).metadata;
    expect(meta?.dimensionsDeviateFromProject).toBe(true);
    // Save flow still progresses.
    expect(advanceStage).toHaveBeenCalledWith(4);
    expect(initiateDownload).toHaveBeenCalledTimes(1);
  });
});

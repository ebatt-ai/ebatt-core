// @vitest-environment jsdom
/**
 * EBATT-652 (#1656, D2 + A4): the PRD's save-path acceptance test.
 *
 * After a Design Studio layout save lands (2xx), the Studio compares the catalogue battery on the
 * form with the project's stored design life and shows `studio-design-life-warning` naming both
 * values. A failed save shows the failure alert and no warning.
 *
 * Mirrors the `studio-save-chip.test.tsx` harness (mocks, `useLayoutGeneration` capture, `settledFor`).
 * The `use3DHydration` mock puts the catalogue battery id on the form once, in an effect.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { useLayoutGeneration as UseLayoutGenerationFn } from "../useLayoutGeneration";
import type { ProjectContext } from "@/lib/project-context/types";
import type { FormState } from "../DesignFormPanel";

type HookParams = Parameters<typeof UseLayoutGenerationFn>[0];
type SettledFn = (ok: boolean) => void;

const activeProjectMock = vi.hoisted(
  () => ({ value: null as null | ProjectContext }),
);
const projectCtxMock = vi.hoisted(() => ({
  value: {
    project: null as null | ProjectContext,
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    advanceStage: vi.fn(async () => {}),
    activate: vi.fn(async () => {}),
    listProjects: vi.fn(async () => [] as unknown[]),
    createProject: vi.fn(async () => ({ id: "new", name: "New" })),
  } as Record<string, unknown>,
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
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => projectCtxMock.value,
  useActiveProject: () => activeProjectMock.value,
}));

vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: null, reportResult: vi.fn() }),
}));

const genMock = vi.hoisted(() => ({ params: null as null | unknown }));
const layoutMock = vi.hoisted(() => ({ result: null as unknown, selectedIndex: 0 }));

vi.mock("../useLayoutGeneration", () => ({
  useLayoutGeneration: (params: unknown) => {
    genMock.params = params;
    return {
      result: layoutMock.result,
      selectedIndex: layoutMock.selectedIndex,
      loading: false,
      error: null,
      handleGenerate: vi.fn(),
      handleResyncTopology: vi.fn(),
      handleCandidateSwitch: vi.fn(),
    };
  },
}));

// EBATT-652: put the catalogue battery id on the form once, exactly as a picker would.
vi.mock("../use3DHydration", async () => {
  const { useEffect, useRef } = await import("react");
  return {
    use3DHydration: (p: {
      project: unknown;
      setForm: (action: React.SetStateAction<FormState>) => void;
    }) => {
      const seen = useRef(false);
      useEffect(() => {
        if (seen.current) return;
        seen.current = true;
        p.setForm((f: FormState) => ({ ...f, batteryId: "7" }));
      }, [p]);
      return { studioRestored: false };
    },
  };
});

vi.mock("../LayoutResultsPanel", () => ({ default: () => null }));
vi.mock("@/components/3d/BatterySceneCanvas", () => ({ default: () => null }));
vi.mock("@/lib/wizard/recommendations", () => ({ getNextStepFor: () => null }));
vi.mock("@/components/projects/ProjectCreateModal", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="project-create-modal" /> : null,
}));

// EBATT-719 Sprint 4 (A6): the studio "Batteries" section and the BOM now mount
// BatteryReviewStatusLine, which would make a second GET /api/v1/batteries/7 and break T20's
// single-fetch assertion. Both bindings are mocked; T20 and T21 stay unedited.
vi.mock("@/components/batteries/BatteryReviewStatusLine", () => ({
  useBatteryReviewStatus: () => undefined,
  default: () => null,
}));

import RoomLayout3DClient from "../RoomLayout3DClient";

const ALPHA = {
  id: "p1",
  name: "Alpha",
  stage: 5,
  stageStatuses: {},
  sizingInputs: {
    agingFactor: null,
    endOfDischargeVpc: null,
    designMarginFactor: null,
    designLifeYears: 20,
    sizingTemperatureC: null,
  },
  requirementsProvenance: {
    designLifeYears: { source: "spec:x", at: "2026-11-07T00:00:00Z", value: 20 },
  },
} as unknown as ProjectContext;

const fetchMock = { patchStatus: 200 };

function hookParams(): HookParams {
  return genMock.params as HookParams;
}

function setProject(proj: ProjectContext): void {
  activeProjectMock.value = proj;
  projectCtxMock.value.project = proj;
}

/** The onSettled the studio passed to the provider along with `patch`. */
function settledFor(patch: unknown): SettledFn {
  const calls = vi.mocked(projectCtxMock.value.patchContextDebounced as SettledFn).mock
    .calls as unknown as Array<[unknown, SettledFn]>;
  const call = calls.find(([p]) => p === patch);
  if (!call) throw new Error("patchContextDebounced was not called with the patch");
  return call[1];
}

/** Battery fetches the Studio made, by url. */
function batteryFetches(): string[] {
  const calls = vi.mocked(globalThis.fetch).mock.calls as unknown as Array<[string, RequestInit?]>;
  return calls.map(([url]) => url).filter((url) => url.startsWith("/api/v1/batteries/"));
}

beforeEach(() => {
  activeProjectMock.value = null;
  projectCtxMock.value.project = null;
  projectCtxMock.value.activate = vi.fn(async () => {});
  projectCtxMock.value.listProjects = vi.fn(async () => [] as unknown[]);
  projectCtxMock.value.patchContext = vi.fn();
  projectCtxMock.value.patchContextDebounced = vi.fn();
  projectCtxMock.value.advanceStage = vi.fn(async () => {});
  genMock.params = null;
  layoutMock.result = null;
  layoutMock.selectedIndex = 0;
  fetchMock.patchStatus = 200;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      return new Response(JSON.stringify({ success: fetchMock.patchStatus === 200 }), { status: fetchMock.patchStatus });
    }
    if (url === "/api/v1/batteries/7") {
      return new Response(JSON.stringify({
        success: true,
        result: { battery: { manufacturer: "EverExceed", model_name: "ST-12100", design_life_years: 10 } },
      }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  }));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("Design Studio design-life warning — EBATT-652 (PRD acceptance)", () => {
  it("T20: a landed save of a 10-year battery against a stored 20 warns, and still shows Saved ✓", async () => {
    setProject(ALPHA);
    render(<RoomLayout3DClient />);
    const patch = { cabinetPlacements: [] };

    act(() => hookParams().patchContextDebounced(patch));
    act(() => settledFor(patch)(true));

    expect(screen.getByTestId("studio-save-chip")).toHaveTextContent("Saved to Alpha ✓");

    const warning = await screen.findByTestId("studio-design-life-warning");
    expect(warning).toHaveAttribute("role", "status");
    expect(warning).toHaveTextContent("10 years");
    expect(warning).toHaveTextContent("20-year");
    expect(batteryFetches()).toEqual(["/api/v1/batteries/7"]);
  });

  it("T21: a failed save shows the failure alert and no design-life warning", () => {
    setProject(ALPHA);
    render(<RoomLayout3DClient />);
    const patch = { cabinetPlacements: [] };

    act(() => hookParams().patchContextDebounced(patch));
    act(() => settledFor(patch)(false));

    expect(screen.getByTestId("studio-save-failed")).toHaveTextContent("Layout not saved to Alpha");
    expect(screen.queryByTestId("studio-design-life-warning")).toBeNull();
    expect(batteryFetches()).toHaveLength(0);
  });
});

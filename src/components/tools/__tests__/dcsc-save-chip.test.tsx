// @vitest-environment jsdom
/**
 * EBATT-330 Sprint 4 — DC System Configurator SaveChip + AttachToProjectModal
 * wiring (plan §4.2). Covers the four Sprint-4 acceptance cases:
 *
 *   1. Visibility: with recommendStatus "ready" + a recommendation the
 *      dcsc-save-chip renders "Save to project"; with "idle" it is absent.
 *   2. Active-project save: click → the DCSC_REPORT doc save fires against the
 *      active project id AND a PATCH /api/v1/projects/{id} persists the snapshot
 *      + stage-3 patch (stage:3, dcSystemResult; no stageStatuses).
 *   3. Attach-then-save (the B1-fix guard): no active project → click opens the
 *      REAL AttachToProjectModal → clicking a real recent-project row drives the
 *      actual pick() → activate(id) → onAttached(=resolveAttach) → action
 *      sequence, and both the save AND the PATCH fire exactly once against the
 *      RESOLVED id. This is the case that fails against the spec's original
 *      pcCtx.patchContext code (which drops RA-1 on the stale-null closure) and
 *      passes against the direct-fetch fix. A mock-flip + rerender here would be
 *      a false-green (EBATT-328 M1 lesson).
 *   4. Saved state: after a real successful save the chip flips to
 *      "Saved to {name} ✓" with a /projects/{id} link.
 *
 * Mocking rationale: AttachToProjectModal calls the *throwing*
 * useProjectContext() unconditionally at mount, so @/hooks/useProjectContext is
 * mocked non-throwingly. The REAL usePendingSave + AttachToProjectModal drive
 * case 3's pick() sequence. @react-pdf/renderer + the DCSC PDF component are
 * stubbed so the save path resolves fast; global.fetch is spied for the PATCH.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

// The module wraps its default export in next/dynamic; stub it so the
// module-level dynamic() call is inert (we import the NAMED export here).
vi.mock("next/dynamic", () => ({
  default: () => {
    function MockedDynamic(): React.ReactElement {
      return <div data-testid="mocked-dynamic" />;
    }
    return MockedDynamic;
  },
}));

// Fast, deterministic stand-ins for the lazy PDF pipeline onSaveClick pulls in.
vi.mock("@react-pdf/renderer", () => ({
  pdf: () => ({
    toBlob: () =>
      Promise.resolve(new Blob(["%PDF-1.7 fake"], { type: "application/pdf" })),
  }),
}));
vi.mock("@/components/tools/DcSystemConfigReportPDF", () => ({
  default: () => null,
}));

// ── DC configurator state hook (controlled via hoisted overrides) ──
const dcStateOverrides = vi.hoisted(
  () => ({ value: {} as Record<string, unknown> }),
);
const recommendationFixture = vi.hoisted(() => ({
  requirement: {
    batteryAgingFactor: 1.25,
    capacityRatingFactor: 1.1,
    batteryTemperatureCorrectionFactor: 1.0,
    totalLoadWatts: 1000,
    totalEnergyDemandWh: 8000,
    designEnergyDemandWh: 9000,
    optimumBatteryCapacityAh: 200,
    continuousLoadCurrentA: 20,
    optimumChargerContinuousRatingA: 30,
  },
  recommendation: {
    cheapest: null,
    smallest: null,
    candidateCount: 3,
    deliveryEstimated: false,
  },
  skippedOriginRows: 0,
}));
const formFixture = vi.hoisted(() => ({
  loads: [{ id: 1, isContinuous: true, powerWatts: 100, durationMinutes: 60 }],
  nominalBatteryVoltage: 48,
  depthOfDischargePercent: 85,
  batteryTemperatureDegreesC: 25,
  futureGrowthContingencyPercent: 10,
  designMarginPercent: 10,
  rechargeRatePercent: 10,
  deliveryLocationId: "",
}));

vi.mock("@/hooks/useDcConfiguratorState", () => ({
  useDcConfiguratorState: () => ({
    form: formFixture,
    patchForm: vi.fn(),
    setLoads: vi.fn(),
    addLoadRow: vi.fn(),
    removeLoadRow: vi.fn(),
    markContinuous: vi.fn(),
    validation: { valid: true, loadErrors: {}, envErrors: {}, formError: null },
    auth: "authenticated",
    requirement: null,
    requirementStatus: "idle",
    recommendation: recommendationFixture,
    recommendStatus: "ready",
    errorMessage: null,
    runRecommend: vi.fn(),
    ...dcStateOverrides.value,
  }),
}));

// ── Project context (non-throwing so AttachToProjectModal mounts safely) ──
const activeProjectMock = vi.hoisted(
  () => ({ value: null as null | { id: string; name: string } }),
);
const projectCtxMock = vi.hoisted(() => ({
  value: {
    project: null as null | { id: string; name: string },
    listProjects: vi.fn(async () => [] as unknown[]),
    activate: vi.fn(async () => {}),
    createProject: vi.fn(),
  } as Record<string, unknown>,
}));
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => projectCtxMock.value,
  useActiveProject: () => activeProjectMock.value,
}));

// ── Save-to-project hook (spy the save call) ──
const saveMock = vi.hoisted(() => ({ value: vi.fn(async () => ({ docRegisterId: "reg" })) }));
vi.mock("@/hooks/useSaveToProject", () => ({
  useSaveToProject: () => ({ save: saveMock.value, isSaving: false, error: null }),
}));

// ── Child render dependencies stubbed (kept lean + provider-free) ──
vi.mock("@/components/tools/DcRecommendationCards", () => ({
  DcRecommendationCards: () => <div data-testid="dc-recommendation-cards" />,
  DcRequirementPanel: () => <div data-testid="dc-requirement-panel" />,
}));
vi.mock("@/components/tools/DcLoadProfileTable", () => ({
  DcLoadProfileTable: () => <div data-testid="dc-load-profile-table" />,
}));
vi.mock("@/components/tools/DcEnvironmentForm", () => ({
  DcEnvironmentForm: () => <div data-testid="dc-environment-form" />,
}));
// Keep the create-project sub-modal inert — the create path is out of scope.
vi.mock("@/components/projects/ProjectCreateModal", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="project-create-modal" /> : null,
}));

import { CosmicDcSystemConfigurator } from "@/components/tools/CosmicDcSystemConfigurator";

const fetchMock = vi.hoisted(() =>
  vi.fn(async (_url: string, _opts?: RequestInit) => ({
    ok: true,
    status: 200,
    json: async () => ({ success: true, result: { project: {} } }),
  })),
);

function patchBodyFor(idFragment: string): Record<string, unknown> {
  const call = fetchMock.mock.calls.find(
    ([url, opts]) => url.includes(idFragment) && opts?.method === "PATCH",
  );
  expect(call, `no PATCH fetch to a URL containing ${idFragment}`).toBeTruthy();
  const init = call![1];
  return JSON.parse(String(init?.body)) as Record<string, unknown>;
}

beforeEach(() => {
  dcStateOverrides.value = {};
  activeProjectMock.value = null;
  projectCtxMock.value.project = null;
  projectCtxMock.value.listProjects = vi.fn(async () => [] as unknown[]);
  projectCtxMock.value.activate = vi.fn(async () => {});
  saveMock.value = vi.fn(async () => ({ docRegisterId: "reg" }));
  fetchMock.mockClear();
  global.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(cleanup);

describe("DC System Configurator SaveChip — EBATT-330 Sprint 4", () => {
  it("visibility: chip reads 'Save to project' when a recommendation is ready, absent when idle", () => {
    const { unmount } = render(<CosmicDcSystemConfigurator />);
    const chip = screen.getByTestId("dcsc-save-chip");
    expect(chip).toHaveTextContent("Save to project");
    unmount();

    dcStateOverrides.value = { recommendStatus: "idle", recommendation: null };
    render(<CosmicDcSystemConfigurator />);
    expect(screen.queryByTestId("dcsc-save-chip")).toBeNull();
  });

  it("active project: clicking saves the DCSC_REPORT and PATCHes the project (stage 3) without opening the modal", async () => {
    activeProjectMock.value = { id: "proj-active", name: "DC-ALPHA" };
    projectCtxMock.value.project = { id: "proj-active", name: "DC-ALPHA" };

    render(<CosmicDcSystemConfigurator />);
    const chip = screen.getByTestId("dcsc-save-chip");
    await act(async () => {
      fireEvent.click(chip);
    });

    // Doc save fired against the active project.
    await waitFor(() => expect(saveMock.value).toHaveBeenCalledTimes(1));
    expect(saveMock.value).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "proj-active",
        docType: "DCSC_REPORT",
        status: "S0",
      }),
    );

    // …and the ProjectContext PATCH persisted the snapshot + stage-3 patch.
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, opts]) =>
            url.includes("/api/v1/projects/proj-active") &&
            opts?.method === "PATCH",
        ),
      ).toBe(true),
    );
    const body = patchBodyFor("/api/v1/projects/proj-active");
    expect(body.stage).toBe(3);
    expect(body).not.toHaveProperty("stageStatuses");
    expect(body.dcSystemResult).not.toBeNull();
    expect(body.dcSystemResult).toBeTruthy();

    // The active-project path never opens the attach modal.
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("R1 guard: no project → real pick() → onAttached() → onClose() sequence fires save + PATCH against the RESOLVED id", async () => {
    // One recent project to pick; activate() mirrors the provider flipping the
    // active project (though the save no longer depends on that re-render — it
    // uses the id resolveAttach threads in).
    projectCtxMock.value.listProjects = vi.fn(async () => [
      { id: "proj-attach", name: "DC-GAMMA", projectCode: null },
    ]);
    projectCtxMock.value.activate = vi.fn(async (id: string) => {
      activeProjectMock.value = { id, name: "DC-GAMMA" };
      projectCtxMock.value.project = { id, name: "DC-GAMMA" };
    });

    render(<CosmicDcSystemConfigurator />);
    const chip = screen.getByTestId("dcsc-save-chip");
    await act(async () => {
      fireEvent.click(chip);
    });

    // Modal opened; nothing persisted yet (project must be resolved first).
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Save to a project")).toBeInTheDocument();
    expect(saveMock.value).not.toHaveBeenCalled();
    expect(
      fetchMock.mock.calls.some(([, opts]) => opts?.method === "PATCH"),
    ).toBe(false);

    // Drive the REAL attach: click a recent-project row →
    // pick() → activate() → onAttached(=resolveAttach) → action.
    const row = await screen.findByTestId("attach-project-row");
    await act(async () => {
      fireEvent.click(row);
    });

    // The queued save + PATCH fired against the RESOLVED id (not the stale
    // useActiveProject=null closure) — exactly once each.
    await waitFor(() =>
      expect(saveMock.value).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: "proj-attach",
          docType: "DCSC_REPORT",
          status: "S0",
        }),
      ),
    );
    expect(saveMock.value).toHaveBeenCalledTimes(1);

    const body = patchBodyFor("/api/v1/projects/proj-attach");
    expect(body.stage).toBe(3);
    expect(body).not.toHaveProperty("stageStatuses");
    expect(body.dcSystemResult).not.toBeNull();
    const patchCalls = fetchMock.mock.calls.filter(
      ([url, opts]) =>
        url.includes("/api/v1/projects/proj-attach") &&
        opts?.method === "PATCH",
    );
    expect(patchCalls).toHaveLength(1);
  });

  it("saved state: after a successful save the chip reads 'Saved to {name} ✓' and links to /projects/{id}", async () => {
    activeProjectMock.value = { id: "proj-active", name: "DC-ALPHA" };
    projectCtxMock.value.project = { id: "proj-active", name: "DC-ALPHA" };

    const { container } = render(<CosmicDcSystemConfigurator />);
    const chip = screen.getByTestId("dcsc-save-chip");
    await act(async () => {
      fireEvent.click(chip);
    });

    // Wait for both awaited ops to resolve → the chip flips to Saved.
    await waitFor(() =>
      expect(screen.getByTestId("dcsc-save-chip")).toHaveTextContent(
        "Saved to DC-ALPHA ✓",
      ),
    );
    const link = container.querySelector('a[href="/projects/proj-active"]');
    expect(link).not.toBeNull();
    expect(link).toHaveTextContent("View in project");
  });
});

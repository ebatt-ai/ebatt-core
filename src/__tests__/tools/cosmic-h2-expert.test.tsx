// @vitest-environment jsdom
/**
 * EBATT-329 Sprint 2 — Cosmic H₂ calculator "Get Expert Review" parity
 * (transcribed from the IEEE 485 sibling, F1 applied: activeProject?.id).
 *
 * Mock scaffold copied from cosmic-h2-writeback-quote.test.tsx, extended with:
 *   - a TOGGLEABLE useAuthenticatedPDFDownload mock (authMock.isAuthenticated)
 *     plus a handleAuthenticationRequired spy for the unauthenticated gate,
 *   - an AskAnExpertModal probe stub (default export) capturing `projectId` +
 *     `initialQuestion`,
 *   - a URL-routed global fetch mock for /api/credits/balance and
 *     /api/v1/project-context/ensure-default.
 *
 * Cases (spec §5 Sprint 2 / plan Test Requirements):
 *   1. Unauthenticated → clicking "Get Expert Review" calls
 *      handleAuthenticationRequired and does NOT open the modal.
 *   2. Authenticated + active project → click fetches /api/credits/balance,
 *      opens the modal with projectId === active project id and a non-empty
 *      EN 50272-2 prefill.
 *   3. Authenticated, no active project → click POSTs
 *      /api/v1/project-context/ensure-default and opens the modal with the
 *      returned id.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { H2VentingCalculatorState } from "@/hooks/useH2VentingCalculatorState";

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

// Fast, deterministic stand-ins for the lazy PDF pipeline.
vi.mock("@react-pdf/renderer", () => ({
  pdf: () => ({
    toBlob: () => Promise.resolve(new Blob(["%PDF-1.7 fake"], { type: "application/pdf" })),
  }),
}));
vi.mock("@/components/tools/HydrogenVentingPDFReport", () => ({
  HydrogenReport: () => null,
}));

// ── AskAnExpertModal probe (DEFAULT export). Renders a marker capturing the
//    resolved projectId + the prefilled question so the tests can assert both. ──
vi.mock("@/components/expert/AskAnExpertModal", () => ({
  default: ({
    open,
    projectId,
    initialQuestion,
  }: {
    open: boolean;
    projectId: string;
    initialQuestion?: string;
  }) =>
    open ? (
      <div
        data-testid="ask-expert-modal"
        data-project-id={projectId}
        data-initial-question={initialQuestion ?? ""}
      />
    ) : null,
}));

// ── Stable apiResult reference so the button renders inside {apiResult && …}. ──
const apiResultMock = vi.hoisted(() => ({
  value: { calculationType: "h2_venting", ventilationFlow: 12.345 } as unknown,
}));

// ── Calculator-state hook (shape copied from the Sprint-1 sibling test) ──
const baseResults = vi.hoisted(() => ({
  roomVolume: "60.0",
  hydrogenProduction: "0.001234",
  naturalVentFlow: "12.345",
  forcedVentFlow: "0.000",
  naturalAirChanges: "0.2100",
  forcedAirChanges: "0.0000",
  apertureArea: "150.0",
  standardApertureArea: "150.0",
  requiredDiameter: "13.8",
  adjustedOneFanFlow: "0.000",
  perFanFlow: "0.000",
  totalFansWithRedundancy: "1",
  isCompliant: true,
  safetyMargin: "50.0",
  safetyStatus: "safe" as const,
  recommendations: ["Maintain natural ventilation openings."],
  forcedVentilationNeeded: false,
}));

vi.mock("@/hooks/useH2VentingCalculatorState", () => ({
  useH2VentingCalculatorState: (): H2VentingCalculatorState =>
    ({
      batteryType: "VRLA",
      chargingMethod: "Float",
      numCells: "24",
      batteryCapacity: "100",
      dilutionFactor: "2",
      length: "5",
      width: "4",
      height: "3",
      batteryVolume: "0.2",
      ventilationType: "Natural",
      fanFlowRate: "0",
      fanFlowMargin: "20",
      fansInParallel: "1",
      fanRedundancy: "1",
      heightDifference: "1.5",
      useStackEffect: false,
      deltaT: "5",
      ambientTemp: "25",
      altitude: "0",
      apiResult: apiResultMock.value,
      isCalculating: false,
      apiError: null,
      hasUserInteracted: true,
      setBatteryType: vi.fn(),
      setChargingMethod: vi.fn(),
      setNumCells: vi.fn(),
      setBatteryCapacity: vi.fn(),
      setDilutionFactor: vi.fn(),
      setLength: vi.fn(),
      setWidth: vi.fn(),
      setHeight: vi.fn(),
      setVentilationType: vi.fn(),
      setFanFlowRate: vi.fn(),
      setFanFlowMargin: vi.fn(),
      setFansInParallel: vi.fn(),
      setFanRedundancy: vi.fn(),
      setHeightDifference: vi.fn(),
      setUseStackEffect: vi.fn(),
      setDeltaT: vi.fn(),
      setAmbientTemp: vi.fn(),
      setAltitude: vi.fn(),
      setHasUserInteracted: vi.fn(),
      isAuthenticatedRef: { current: false },
      results: baseResults,
      withInteraction:
        <T,>(setter: (v: T) => void) =>
        (v: T) =>
          setter(v),
      resetCalculator: vi.fn(),
    }) as unknown as H2VentingCalculatorState,
}));

// ── Project context — useActiveProject supplies the active-project id branch;
//    useProjectContext is inert here (write-back is exercised in the Sprint-1
//    suite). ──
type ActiveProject = {
  id: string;
  name: string;
  stage: number;
  stageStatuses: Record<string, string>;
} | null;

const activeProjectMock = vi.hoisted(() => ({ value: null as ActiveProject }));
const projectCtxMock = vi.hoisted(() => ({
  throws: false,
  value: {
    project: null as ActiveProject,
    patchContext: vi.fn(async () => {}),
    advanceStage: vi.fn(async () => {}),
    listProjects: vi.fn(async () => [] as unknown[]),
    activate: vi.fn(async () => {}),
    createProject: vi.fn(),
  } as Record<string, unknown>,
}));
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => {
    if (projectCtxMock.throws) {
      throw new Error("useProjectContext must be used within <ProjectContextProvider>");
    }
    return projectCtxMock.value;
  },
  useActiveProject: () => activeProjectMock.value,
}));

// ── Auto-save hook (inert; SaveChip wiring is EBATT-328, not this sprint) ──
const autoSaveMock = vi.hoisted(() => ({
  value: {
    saved: null as null | { docNumber: string; revisionLetter: string },
    isSaving: false,
    banner: null as unknown,
    saveDraft: vi.fn(),
    saveProUpgrade: vi.fn(),
  },
}));
vi.mock("@/hooks/useCalculatorAutoSave", () => ({
  useCalculatorAutoSave: () => autoSaveMock.value,
  predictNextRevisionLetter: () => "B",
}));

// ── PDF-download hook — toggleable auth for the expert gate; TierSelectionModal
//    stubbed inert. ──
const authMock = vi.hoisted(() => ({
  isAuthenticated: false,
  handleAuthenticationRequired: vi.fn(),
}));
vi.mock("@/hooks/useAuthenticatedPDFDownload", () => ({
  useAuthenticatedPDFDownload: () => ({
    authentication: { isAuthenticated: authMock.isAuthenticated, user: null },
    credits: { balance: 0, loading: false, error: null },
    isGenerating: false,
    error: null,
    showTierSelection: false,
    availableTiers: [],
    selectedTier: null,
    initiateDownload: vi.fn(),
    selectTier: vi.fn(),
    confirmDownload: vi.fn(),
    handleAuthenticationRequired: authMock.handleAuthenticationRequired,
    closeTierSelection: vi.fn(),
  }),
}));
vi.mock("@/components/tools/TierSelectionModal", () => ({
  TierSelectionModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="tier-selection-modal" /> : null,
}));
vi.mock("@/components/projects/ProjectCreateModal", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="project-create-modal" /> : null,
}));

import { CosmicHydrogenVentingCalculator } from "@/components/tools/CosmicHydrogenVentingCalculator";

// URL-routed fetch mock: credits balance + ensure-default.
function installFetchMock(): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (url: unknown) => {
    const u = String(url);
    if (u.includes("/api/credits/balance")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ balance: { total_credits: 7 } }),
      };
    }
    if (u.includes("/api/v1/project-context/ensure-default")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ result: { id: "ensured-proj-9" } }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  });
  vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);
  return fetchMock;
}

beforeEach(() => {
  activeProjectMock.value = null;
  projectCtxMock.throws = false;
  authMock.isAuthenticated = false;
  authMock.handleAuthenticationRequired = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Cosmic H₂ — Get Expert Review (EBATT-329 Sprint 2)", () => {
  it("case 1: unauthenticated → click triggers auth prompt, no modal", async () => {
    authMock.isAuthenticated = false;
    installFetchMock();

    render(<CosmicHydrogenVentingCalculator />);

    const button = screen.getByRole("button", { name: "Get Expert Review" });
    await act(async () => {
      fireEvent.click(button);
    });

    expect(authMock.handleAuthenticationRequired).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("ask-expert-modal")).not.toBeInTheDocument();
  });

  it("case 2: authenticated + active project → opens modal with active id + EN 50272-2 prefill", async () => {
    authMock.isAuthenticated = true;
    activeProjectMock.value = {
      id: "proj-active-3",
      name: "H2-ALPHA",
      stage: 4,
      stageStatuses: {},
    };
    const fetchMock = installFetchMock();

    render(<CosmicHydrogenVentingCalculator />);

    const button = screen.getByRole("button", { name: "Get Expert Review" });
    await act(async () => {
      fireEvent.click(button);
    });

    const modal = await waitFor(() => screen.getByTestId("ask-expert-modal"));
    expect(modal).toHaveAttribute("data-project-id", "proj-active-3");
    const question = modal.getAttribute("data-initial-question") ?? "";
    expect(question).toContain("EN 50272-2");
    expect(question.length).toBeGreaterThan(0);

    // Credit balance was fetched; ensure-default was NOT (active project present).
    const calledUrls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(calledUrls.some((u) => u.includes("/api/credits/balance"))).toBe(true);
    expect(
      calledUrls.some((u) => u.includes("/api/v1/project-context/ensure-default")),
    ).toBe(false);
  });

  it("case 3: authenticated, no active project → POSTs ensure-default, opens modal with returned id", async () => {
    authMock.isAuthenticated = true;
    activeProjectMock.value = null;
    const fetchMock = installFetchMock();

    render(<CosmicHydrogenVentingCalculator />);

    const button = screen.getByRole("button", { name: "Get Expert Review" });
    await act(async () => {
      fireEvent.click(button);
    });

    const modal = await waitFor(() => screen.getByTestId("ask-expert-modal"));
    expect(modal).toHaveAttribute("data-project-id", "ensured-proj-9");

    const ensureCall = fetchMock.mock.calls.find((c) =>
      String(c[0]).includes("/api/v1/project-context/ensure-default"),
    );
    expect(ensureCall).toBeTruthy();
    expect((ensureCall?.[1] as RequestInit | undefined)?.method).toBe("POST");
  });
});

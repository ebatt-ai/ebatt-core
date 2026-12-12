// @vitest-environment jsdom
/**
 * EBATT-328 Sprint 4 — H2 venting (Cosmic) SaveChip + AttachToProjectModal wiring.
 *
 * Verbatim mirror of the reviewed Sprint-3 IEEE 485 save-chip test, adapted to
 * the H2 calculator. Covers the four acceptance cases (plan §3 Phase 3 File A):
 *   1. No active project → chip reads "Save to project"; clicking opens the
 *      shared AttachToProjectModal (no save fires — the modal opened instead).
 *   2. Saved state (autoSave.saved set) → chip reads "Saved to {name} ✓" with a
 *      /projects/{id} link.
 *   3. Active project → clicking the chip saves immediately (autoSave.saveDraft
 *      fires) WITHOUT opening the modal.
 *   4. (R1/B1 guard) No project → click opens modal; clicking a real recent-
 *      project row drives the actual AttachToProjectModal.pick() → onAttached()
 *      → onClose() sequence, and the queued save fires against the RESOLVED
 *      project id — proving the no-project→attach→save path persists (not a
 *      Sprint-3-M1-style false-green that only flips a mock + rerender).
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

// Fast, deterministic stand-ins for the lazy PDF pipeline generatePDFBlob pulls
// in — so the draft path reaches autoSave.saveDraft without loading @react-pdf.
vi.mock("@react-pdf/renderer", () => ({
  pdf: () => ({
    toBlob: () => Promise.resolve(new Blob(["%PDF-1.7 fake"], { type: "application/pdf" })),
  }),
}));
vi.mock("@/components/tools/HydrogenVentingPDFReport", () => ({
  HydrogenReport: () => null,
}));

// ── Calculator-state hook (shape copied from cosmic-h2-pdf-flow.test) ──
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
      // Truthy so the result footer (hence the save chip) renders.
      apiResult: { ventilationFlow: 12.345 } as unknown,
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

// ── Auto-save hook (drives saved/isSaving; spies saveDraft) ──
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

// ── PDF-download hook + tier modal stubbed inert (out of these cases' scope) ──
vi.mock("@/hooks/useAuthenticatedPDFDownload", () => ({
  useAuthenticatedPDFDownload: () => ({
    authentication: { isAuthenticated: false, user: null },
    credits: { balance: 0, loading: false, error: null },
    isGenerating: false,
    error: null,
    showTierSelection: false,
    availableTiers: [],
    selectedTier: null,
    initiateDownload: vi.fn(),
    selectTier: vi.fn(),
    confirmDownload: vi.fn(),
    handleAuthenticationRequired: vi.fn(),
    closeTierSelection: vi.fn(),
  }),
}));
vi.mock("@/components/tools/TierSelectionModal", () => ({
  TierSelectionModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="tier-selection-modal" /> : null,
}));
// Keep the create-project sub-modal inert — the create path is out of these cases.
vi.mock("@/components/projects/ProjectCreateModal", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="project-create-modal" /> : null,
}));

import { CosmicHydrogenVentingCalculator } from "@/components/tools/CosmicHydrogenVentingCalculator";

beforeEach(() => {
  activeProjectMock.value = null;
  projectCtxMock.value.project = null;
  projectCtxMock.value.listProjects = vi.fn(async () => [] as unknown[]);
  projectCtxMock.value.activate = vi.fn(async () => {});
  autoSaveMock.value.saved = null;
  autoSaveMock.value.isSaving = false;
  autoSaveMock.value.saveDraft = vi.fn();
});

afterEach(cleanup);

describe("H2 (Cosmic) SaveChip — EBATT-328 Sprint 4", () => {
  it("no active project: chip reads 'Save to project' and clicking opens the attach modal", async () => {
    render(<CosmicHydrogenVentingCalculator />);

    const chip = screen.getByTestId("h2-save-chip");
    expect(chip).toHaveTextContent("Save to project");
    expect(screen.queryByRole("dialog")).toBeNull();

    await act(async () => {
      fireEvent.click(chip);
    });

    // The shared AttachToProjectModal is now open (real Modal → portal dialog).
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Save to a project")).toBeInTheDocument();
    // No save fired — the modal was opened instead.
    expect(autoSaveMock.value.saveDraft).not.toHaveBeenCalled();
  });

  it("saved state: chip reads 'Saved to {name} ✓' and links to /projects/{id}", () => {
    activeProjectMock.value = { id: "proj-1", name: "H2-ALPHA" };
    projectCtxMock.value.project = { id: "proj-1", name: "H2-ALPHA" };
    autoSaveMock.value.saved = { docNumber: "H2-ALPHA-H2VENT-001", revisionLetter: "A" };

    const { container } = render(<CosmicHydrogenVentingCalculator />);

    const chip = screen.getByTestId("h2-save-chip");
    expect(chip).toHaveTextContent("Saved to H2-ALPHA ✓");
    const link = container.querySelector('a[href="/projects/proj-1"]');
    expect(link).not.toBeNull();
    expect(link).toHaveTextContent("View in project");
  });

  it("active project: clicking the chip saves immediately without opening the modal", async () => {
    activeProjectMock.value = { id: "proj-2", name: "H2-BETA" };
    projectCtxMock.value.project = { id: "proj-2", name: "H2-BETA" };

    render(<CosmicHydrogenVentingCalculator />);

    const chip = screen.getByTestId("h2-save-chip");
    await act(async () => {
      fireEvent.click(chip);
    });

    // Immediate branch: generatePDFBlob('draft', 'proj-2') → autoSave.saveDraft.
    await waitFor(() => expect(autoSaveMock.value.saveDraft).toHaveBeenCalledTimes(1));
    expect(autoSaveMock.value.saveDraft).toHaveBeenCalledWith(expect.anything(), "proj-2");
    // …and the attach modal was NOT opened (this is the active-project path).
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("R1/B1 guard: save fires via the real pick() → onAttached() → onClose() sequence, against the resolved project id", async () => {
    // One recent project to pick, and an activate() that mirrors the provider
    // flipping the active project — though, by design, the save no longer
    // depends on that re-render (it uses the id resolveAttach threads in).
    projectCtxMock.value.listProjects = vi.fn(async () => [
      { id: "proj-3", name: "H2-GAMMA", projectCode: null },
    ]);
    projectCtxMock.value.activate = vi.fn(async (id: string) => {
      activeProjectMock.value = { id, name: "H2-GAMMA" };
      projectCtxMock.value.project = { id, name: "H2-GAMMA" };
    });

    // No active project at click time.
    render(<CosmicHydrogenVentingCalculator />);

    const chip = screen.getByTestId("h2-save-chip");
    await act(async () => {
      fireEvent.click(chip);
    });

    // Modal opened; the save has NOT fired yet (project must be resolved first).
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(autoSaveMock.value.saveDraft).not.toHaveBeenCalled();

    // Drive the REAL attach: click a recent-project row. This runs
    // AttachToProjectModal.pick() → activate() → onAttached(=resolveAttach) →
    // onClose() — the exact sequence a stale-closure wiring would drop.
    const row = await screen.findByTestId("attach-project-row");
    await act(async () => {
      fireEvent.click(row);
    });

    // The queued save fired against the RESOLVED project id (not the stale
    // useActiveProject=null closure) — the flagship no-project→attach→save path.
    await waitFor(() =>
      expect(autoSaveMock.value.saveDraft).toHaveBeenCalledWith(
        expect.anything(),
        "proj-3",
      ),
    );
    expect(autoSaveMock.value.saveDraft).toHaveBeenCalledTimes(1);
  });
});

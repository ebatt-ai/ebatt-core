// @vitest-environment jsdom
/**
 * Unit tests for ProjectPageClient (EBATT-211 Phase 2).
 * Verifies name + stage render, back-link href, and presence of PackagesIndexCard.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

import ProjectPageClient from "@/app/projects/[id]/ProjectPageClient";
import { ToastProvider } from "@/components/ui/ToastProvider";
import type { ProjectContext } from "@/lib/project-context/types";
import type { DesignPackage } from "@/lib/design-package/types";

function makeProject(overrides: Partial<ProjectContext> = {}): ProjectContext {
  return {
    id: "proj-1",
    userId: "user-abc",
    name: "Test Project",
    projectCode: "PRJ-ABCDEF",
    createdAt: "2026-04-18T00:00:00Z",
    updatedAt: "2026-04-18T00:00:00Z",
    archivedAt: null,
    stage: 1,
    stageStatuses: {
      1: "touched",
      2: "not-started",
      3: "not-started",
      4: "not-started",
      5: "not-started",
      6: "not-started",
      7: "not-started",
      8: "not-started",
      9: "not-started",
      10: "not-started",
    },
    projectType: "battery",
    application: "telecom",
    location: {
      country: null,
      region: null,
      lat: null,
      lng: null,
      altitudeM: null,
      seismicZone: null,
    },
    systemVoltageV: null,
    loadProfile: { presetId: null, steps: [] },
    backupTimeMinutes: null,
    temperatureRangeC: null,
    redundancy: null,
    standards: [],
    chemistryPreference: null,
    seismicZone: null,
    ieee485Result: null,
    h2VentResult: null,
    selectedBattery: {
      batteryId: null,
      userBatteryId: null,
      quantity: null,
      seriesGroups: null,
      parallelGroups: null,
    },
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
    documentRegisterId: null,
    designPackageId: null,
    complianceChecklistItems: [],
    hybridTopology: null,
    hybridSimulationId: null,
    hybridOptimisationId: null,
    hybridSelectedDesign: null,
    primaryConversationId: null,
    pinnedArtifactIds: [],
    ...overrides,
  } as ProjectContext;
}

const packages: DesignPackage[] = [
  {
    id: "pkg-1",
    projectId: "proj-1",
    workflowId: "wf-1",
    purchaseId: null,
    packageType: "TECHNICAL_DOCS",
    status: "COMPLETE",
    docCountExpected: 2,
    docCountGenerated: 2,
    createdBy: "user-abc",
    createdAt: 1_700_000_000,
    completedAt: 1_700_000_100,
    errorMessage: null,
  },
];

describe("ProjectPageClient (EBATT-211 Phase 2)", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders the project name as a heading", () => {
    const project = makeProject({ name: "Test Project" });
    render(
      <ToastProvider><ProjectPageClient project={project} packages={packages} quotes={[]} /></ToastProvider>,
    );
    expect(
      screen.getByRole("heading", { name: /Test Project/ }),
    ).toBeInTheDocument();
  });

  it("renders the stage badge and application", () => {
    const project = makeProject({ stage: 3, application: "substation" });
    render(
      <ToastProvider><ProjectPageClient project={project} packages={[]} quotes={[]} /></ToastProvider>,
    );
    expect(screen.getByText(/Stage 3/i)).toBeInTheDocument();
    // Header span only: EBATT-535's Application row in the requirements card renders it as a link too.
    expect(screen.getByText(/substation/i, { selector: "span" })).toBeInTheDocument();
  });

  it("renders a back-link defaulting to /projects when no AI Assistant referrer", () => {
    const project = makeProject({ id: "proj-42" });
    render(
      <ToastProvider><ProjectPageClient project={project} packages={[]} quotes={[]} /></ToastProvider>,
    );
    const link = screen.getByRole("link", { name: /Back to projects/i });
    expect(link).toHaveAttribute("href", "/projects");
  });

  it("embeds the PackagesIndexCard region", () => {
    const project = makeProject();
    render(
      <ToastProvider><ProjectPageClient project={project} packages={packages} quotes={[]} /></ToastProvider>,
    );
    expect(screen.getByTestId("packages-index-card")).toBeInTheDocument();
  });

  it("embeds the QuotesCard region", () => {
    const project = makeProject();
    render(
      <ToastProvider><ProjectPageClient project={project} packages={packages} quotes={[]} /></ToastProvider>,
    );
    expect(screen.getByTestId("quotes-card")).toBeInTheDocument();
  });

  it("renders the project_code chip in the header when projectCode is set", () => {
    const project = makeProject({ projectCode: "PRJ-102C9A" });
    render(
      <ToastProvider><ProjectPageClient project={project} packages={[]} quotes={[]} /></ToastProvider>,
    );
    expect(screen.getByText("PRJ-102C9A")).toBeInTheDocument();
    expect(screen.getByTestId("project-header-code")).toBeInTheDocument();
  });

  it("omits the project_code chip when projectCode is null", () => {
    const project = makeProject({ projectCode: null });
    render(
      <ToastProvider><ProjectPageClient project={project} packages={[]} quotes={[]} /></ToastProvider>,
    );
    expect(screen.queryByTestId("project-header-code")).toBeNull();
  });

  // EBATT-320 Sprint 5 composed the workspace (stage rail + next-step hint +
  // summary card + six phase panels) between the header and the four retained
  // cards. EBATT-337 Sprint 3 replaces the E6 phase panel with the
  // PackageBuilderPanel, so there are now five PhasePanels (E1–E5) + one
  // package-builder-panel.
  it("composes the stage rail, five phase panels + the E6 package builder panel, and the summary card", () => {
    const project = makeProject();
    render(
      <ToastProvider><ProjectPageClient project={project} packages={packages} quotes={[]} /></ToastProvider>,
    );
    expect(screen.getByTestId("stage-rail")).toBeInTheDocument();
    expect(screen.getAllByTestId("phase-panel")).toHaveLength(5);
    expect(screen.getAllByTestId("package-builder-panel")).toHaveLength(1);
    expect(screen.getByTestId("context-summary-card")).toBeInTheDocument();
  });

  it("retains all four existing cards below the new workspace blocks (regression)", () => {
    const project = makeProject();
    render(
      <ToastProvider><ProjectPageClient project={project} packages={packages} quotes={[]} /></ToastProvider>,
    );
    // EBATT-337 Sprint 3: packages-index-card is now the single folded instance
    // inside the E6 PackageBuilderPanel (the standalone render was removed). It is
    // still resolvable via getByTestId — exactly one instance, so no "multiple
    // elements" throw (plan R-4 / FB-2).
    expect(screen.getByTestId("packages-index-card")).toBeInTheDocument();
    expect(screen.getByTestId("documents-card")).toBeInTheDocument();
    expect(screen.getByTestId("ask-expert-card")).toBeInTheDocument();
    expect(screen.getByTestId("quotes-card")).toBeInTheDocument();
  });

  // EBATT-337 Sprint 3 §5.3 case 3: the E6 PackageBuilderPanel renders after the
  // last (E5) PhasePanel in DOM order.
  it("renders the E6 package builder panel after the E5 phase panel (DOM order)", () => {
    render(
      <ToastProvider><ProjectPageClient project={makeProject()} packages={packages} quotes={[]} /></ToastProvider>,
    );
    const panels = screen.getAllByTestId("phase-panel");
    const e6 = screen.getByTestId("package-builder-panel");
    const e5 = panels[panels.length - 1];
    expect(
      e5.compareDocumentPosition(e6) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  // EBATT-337 Sprint 3 §5.3 case 2 (defensive): the fold did not drop the region
  // — the folded PackagesIndexCard renders inside the panel's package-fold.
  it("keeps the folded package region (package-fold) inside the E6 panel", () => {
    render(
      <ToastProvider><ProjectPageClient project={makeProject()} packages={packages} quotes={[]} /></ToastProvider>,
    );
    const fold = screen.getByTestId("package-fold");
    expect(fold).toBeInTheDocument();
    expect(fold.contains(screen.getByTestId("packages-index-card"))).toBe(true);
  });

  it("shows the next-step hint pointing at E1 for the default (stage 1 touched) fixture", () => {
    const project = makeProject();
    render(
      <ToastProvider><ProjectPageClient project={project} packages={packages} quotes={[]} /></ToastProvider>,
    );
    const hint = screen.getByTestId("next-step-hint");
    expect(hint).toBeInTheDocument();
    expect(hint.getAttribute("data-phase")).toBe("E1");
  });

  it("hides the next-step hint when every stage is complete", () => {
    const project = makeProject({
      stageStatuses: {
        1: "complete",
        2: "complete",
        3: "complete",
        4: "complete",
        5: "complete",
        6: "complete",
        7: "complete",
        8: "complete",
        9: "complete",
        10: "complete",
      },
    });
    render(
      <ToastProvider><ProjectPageClient project={project} packages={packages} quotes={[]} /></ToastProvider>,
    );
    expect(screen.queryByTestId("next-step-hint")).toBeNull();
  });
});

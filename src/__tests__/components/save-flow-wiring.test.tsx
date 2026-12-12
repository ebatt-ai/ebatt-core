// @vitest-environment jsdom
/**
 * Save-flow wiring smoke tests (EBATT-226 Sprint 4).
 *
 * Eight cases (seven per spec §5 Sprint 4; (g) split into (g)/(g2) by EBATT-391):
 *   (a) IEEE485SizingCalculator wires SLD save with docType='SLD' + SingleLineDiagramPDF
 *   (b) RoomLayoutClient wires FLOOR save with docType='FLOOR' + FloorPlanPDF
 *   (c) InstallDocsCard with targetDocType='INSTALL' renders InstallationChecklist
 *   (d) InstallDocsCard with targetDocType='MAINT' renders MaintenanceSchedule
 *   (e) CERT485 + CERT50272 still routed through producer-dispatch (regression)
 *   (f) HYBRID still routed through producer-dispatch (regression — Sprint 4 untouched)
 *   (g) FLOOR + Legacy SLD Save buttons hidden (not disabled) when no active project
 *   (g2) Cosmic SLD uses the EBATT-328 SaveChip + pending-save path instead
 *
 * (a)+(b)+(g)+(g2) are validated as structural source-file assertions because
 * full rendering of IEEE485SizingCalculator / RoomLayoutClient requires
 * an extensive workflow + auth scaffolding outside Sprint 4 scope.
 */
import React from "react";
import fs from "fs";
import path from "path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";

// ----- Module mocks (must be declared before card import) -----------------

let mockProject: { id: string; name: string } | null = null;
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: mockProject,
    status: mockProject ? "ready" : "idle",
    error: null,
    activate: vi.fn(),
    deactivate: vi.fn(),
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    createProject: vi.fn(),
    archiveActive: vi.fn(),
    listProjects: vi.fn(),
  }),
  useActiveProject: () => mockProject,
}));

const saveDeliverableMock = vi.fn();
vi.mock("@/hooks/useSaveAiDeliverable", () => ({
  useSaveAiDeliverable: () => ({
    saveDeliverable: saveDeliverableMock,
    saving: false,
    error: null,
  }),
}));

import { InstallDocsCard } from "@/components/ai/cards/install-docs-card";
import type { InstallationDocsOutput } from "@/components/ai/cards/install-docs-card";
import { ChatActionProvider } from "@/components/ai/ChatActionContext";
import { SUPPORTED_DOC_TYPES } from "@/lib/packages/producer-dispatch";

function readSource(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), "utf8");
}

function renderCard(
  data: InstallationDocsOutput,
  isAuthenticated = true,
): ReturnType<typeof render> {
  return render(
    <ChatActionProvider
      value={{ sendMessage: async () => {}, isAuthenticated }}
    >
      <InstallDocsCard data={data} />
    </ChatActionProvider>,
  );
}

function makeDocsOutput(
  overrides: Partial<InstallationDocsOutput> = {},
): InstallationDocsOutput {
  return {
    workflowId: "wf-1",
    chemistry: "vrla",
    chemistryName: "VRLA",
    batteryModel: "C&D MSE-12V155",
    documentsReady: ["installation_checklist", "maintenance_schedule"],
    installationSections: 6,
    maintenanceTasks: 12,
    shouldSuggestSave: true,
    targetDocType: "INSTALL",
    summary: "Installation checklist ready.",
    ...overrides,
  };
}

beforeEach(() => {
  saveDeliverableMock.mockReset();
  saveDeliverableMock.mockResolvedValue({
    docRegisterId: "reg-1",
    docVersionId: "ver-1",
    revisionLetter: "A",
    docNumber: "PRJ-ABC123-INSTALL-001",
    sha256: "a".repeat(64),
    createdAt: "2026-05-05T00:00:00Z",
  });
  mockProject = { id: "proj-1", name: "DC-ALPHA" };
});

afterEach(() => {
  cleanup();
});

describe("EBATT-226 Sprint 4 — save-flow wiring", () => {
  it("(a) SLDSaveButton wires SLD save with docType='SLD' + SingleLineDiagramPDF", () => {
    const src = readSource("src/components/tools/SLDSaveButton.tsx");
    expect(src).toMatch(/useSaveAiDeliverable/);
    expect(src).toMatch(/SingleLineDiagramPDF/);
    expect(src).toMatch(/docType:\s*['"]SLD['"]/);
  });

  it("(b) RoomLayoutClient FLOOR save uses docType='FLOOR' + FloorPlanPDF", () => {
    const src = readSource("src/app/room-layout/RoomLayoutClient.tsx");
    expect(src).toMatch(/useSaveAiDeliverable/);
    expect(src).toMatch(/FloorPlanPDF/);
    expect(src).toMatch(/docType:\s*['"]FLOOR['"]/);
  });

  it("(c) InstallDocsCard targetDocType='INSTALL' saves with InstallationChecklist", async () => {
    renderCard(makeDocsOutput({ targetDocType: "INSTALL" }), true);
    fireEvent.click(screen.getByRole("button", { name: /Save to Project/i }));
    await waitFor(() => {
      expect(saveDeliverableMock).toHaveBeenCalledTimes(1);
    });
    const call = saveDeliverableMock.mock.calls[0][0];
    expect(call.docType).toBe("INSTALL");
    const componentName =
      call.pdfComponent?.type?.displayName ?? call.pdfComponent?.type?.name;
    expect(componentName).toBe("InstallationChecklist");
  });

  it("(d) InstallDocsCard targetDocType='MAINT' saves with MaintenanceSchedule", async () => {
    renderCard(makeDocsOutput({ targetDocType: "MAINT" }), true);
    fireEvent.click(screen.getByRole("button", { name: /Save to Project/i }));
    await waitFor(() => {
      expect(saveDeliverableMock).toHaveBeenCalledTimes(1);
    });
    const call = saveDeliverableMock.mock.calls[0][0];
    expect(call.docType).toBe("MAINT");
    const componentName =
      call.pdfComponent?.type?.displayName ?? call.pdfComponent?.type?.name;
    expect(componentName).toBe("MaintenanceSchedule");
  });

  it("(e) CERT485 + CERT50272 still routed through producer-dispatch (regression)", () => {
    expect(SUPPORTED_DOC_TYPES).toContain("CERT485");
    expect(SUPPORTED_DOC_TYPES).toContain("CERT50272");
  });

  it("(f) HYBRID still routed through producer-dispatch — Sprint 4 untouched (regression)", () => {
    expect(SUPPORTED_DOC_TYPES).toContain("HYBRID");
  });

  it("(g) FLOOR + Legacy SLD Save buttons hidden (not disabled) when no active project", () => {
    // IEEE485SizingCalculator.tsx is now a thin variant router; EBATT-226's invariant
    // lives in the Legacy implementation (:1448).
    const sldSrc = readSource(
      "src/components/tools/LegacyIEEE485SizingCalculator.tsx",
    );
    // Save block is wrapped in `pcProject?.id && (...)` — null project = no render.
    expect(sldSrc).toMatch(/pcProject\?\.id\s*&&/);

    const floorSrc = readSource("src/app/room-layout/RoomLayoutClient.tsx");
    // Save block is wrapped in `project?.id && (...)` — null project = no render.
    expect(floorSrc).toMatch(/project\?\.id\s*&&/);
  });

  it("(g2) Cosmic SLD uses the EBATT-328 persistent SaveChip + pending-save path instead", () => {
    // EBATT-328 Sprint 3 deliberately superseded EBATT-226's hide-when-no-project rule
    // in the DEFAULT variant: the chip renders whenever there is a result (the
    // `ieee485Result &&` gate at :742) and a click with no active project routes
    // through usePendingSave's attach-then-save flow (:431-433).
    // Cosmic has no `pcProject?.id &&` guard at all, so it needs its own assertion.
    const cosmicSrc = readSource(
      "src/components/tools/CosmicIEEE485SizingCalculator.tsx",
    );
    expect(cosmicSrc).toContain("<SaveChip");
    expect(cosmicSrc).toMatch(/pending\.requestSave\(\s*\(projectId\)/);
  });
});

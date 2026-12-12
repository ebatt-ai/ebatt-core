// @vitest-environment jsdom
/**
 * Tests for EBATT-215 Sprint 5 Phase 2 — InstallDocsCard.
 *
 * Four Vitest cases per plan §5 Phase 2:
 *   1. renders chemistry + metadata
 *   2. shows Save button when project is active
 *   3. hides Save button when no active project (not merely disabled)
 *   4. clicking Save calls saveDeliverable with docType 'INSTALL'
 *
 * The card composes useSaveAiDeliverable and useProjectContext. Both are
 * mocked here so tests exercise only the card's own gating + wiring logic.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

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
import { batteryReviewCaveat, type BatteryReviewState } from "@/lib/batteries/review-caveat";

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

// ----- Fixtures -----------------------------------------------------------

function makeOutput(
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
    summary:
      "Installation checklist and maintenance schedule ready for VRLA system.",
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
    createdAt: "2026-04-22T00:00:00Z",
  });
  mockProject = { id: "proj-1", name: "DC-ALPHA" };
});

const realFetch = global.fetch;

afterEach(() => {
  cleanup();
  global.fetch = realFetch;
});

// ----- Cases --------------------------------------------------------------

describe("InstallDocsCard — rendering", () => {
  it("renders chemistry name and battery model", () => {
    renderCard(makeOutput());
    // VRLA appears in the chemistry badge AND the summary line.
    expect(screen.getAllByText(/VRLA/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/C&D MSE-12V155/)).toBeInTheDocument();
    expect(screen.getByText(/6 sections/i)).toBeInTheDocument();
    expect(screen.getByText(/12 tasks/i)).toBeInTheDocument();
  });
});

describe("InstallDocsCard — Save button gating", () => {
  it("shows Save to Project button when authenticated and shouldSuggestSave=true", () => {
    mockProject = { id: "proj-1", name: "DC-ALPHA" };
    renderCard(makeOutput({ shouldSuggestSave: true }), true);
    expect(
      screen.getByRole("button", { name: /Save to Project/i }),
    ).toBeInTheDocument();
  });

  // #47: authed users without a project still see Save (hook bootstraps default).
  it("shows Save to Project button when authenticated with no project", () => {
    mockProject = null;
    renderCard(makeOutput({ shouldSuggestSave: true }), true);
    expect(
      screen.getByRole("button", { name: /Save to Project/i }),
    ).toBeInTheDocument();
  });

  it("hides Save button when unauthenticated", () => {
    mockProject = null;
    renderCard(makeOutput({ shouldSuggestSave: true }), false);
    expect(
      screen.queryByRole("button", { name: /Save to Project/i }),
    ).not.toBeInTheDocument();
  });
});

describe("InstallDocsCard — Save click wiring", () => {
  it("clicking Save calls saveDeliverable with docType INSTALL", async () => {
    mockProject = { id: "proj-1", name: "DC-ALPHA" };
    renderCard(makeOutput(), true);

    const btn = screen.getByRole("button", { name: /Save to Project/i });
    fireEvent.click(btn);

    await waitFor(() => {
      expect(saveDeliverableMock).toHaveBeenCalledTimes(1);
    });
    expect(saveDeliverableMock).toHaveBeenCalledWith(
      expect.objectContaining({
        docType: "INSTALL",
      }),
    );
  });
});

/**
 * EBATT-719 Sprint 3 (A5): the status is read when the PDF element is built,
 * never at tool time. Absent `batteryId` (an output persisted before this spec)
 * fails closed to 'unavailable' WITHOUT a request; an explicit null makes no
 * request and prints no caveat; a catalogue id makes exactly one GET.
 */
describe("InstallDocsCard — battery review status at Save (EBATT-719)", () => {
  type SavedArg = {
    pdfComponent: {
      props: { projectSummary: { batteryReviewStatus?: BatteryReviewState | null } };
    };
  };

  type BatteryAnswer = "unreviewed" | "verified" | "flagged" | "404";

  function stubBatteryFetch(answer: BatteryAnswer): ReturnType<typeof vi.fn> {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      answer === "404"
        ? new Response("not found", { status: 404 })
        : new Response(
            JSON.stringify({ success: true, result: { battery: { review_status: answer } } }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
    );
    global.fetch = fetchMock as unknown as typeof global.fetch;
    return fetchMock;
  }

  function projectSummaryOf(arg: SavedArg): SavedArg["pdfComponent"]["props"]["projectSummary"] {
    return arg.pdfComponent.props.projectSummary;
  }

  async function saveOnce(data: InstallationDocsOutput): Promise<SavedArg> {
    renderCard(data, true);
    fireEvent.click(screen.getByRole("button", { name: /Save to Project/i }));
    await waitFor(() => expect(saveDeliverableMock).toHaveBeenCalledTimes(1));
    return saveDeliverableMock.mock.calls[0][0] as SavedArg;
  }

  it("reads the catalogue battery's status once and passes it to the element", async () => {
    const fetchMock = stubBatteryFetch("unreviewed");
    const arg = await saveOnce(makeOutput({ batteryId: "812" }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/v1/batteries/812");
    expect(projectSummaryOf(arg).batteryReviewStatus).toBe("unreviewed");
  });

  it("makes no request and prints no caveat for an explicit null battery id", async () => {
    const fetchMock = stubBatteryFetch("unreviewed");
    const arg = await saveOnce(makeOutput({ batteryId: null }));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(batteryReviewCaveat(projectSummaryOf(arg).batteryReviewStatus)).toBeNull();
  });

  it("fails closed to 'unavailable' without a request when the output has no batteryId key (A5)", async () => {
    const fetchMock = stubBatteryFetch("unreviewed");
    const arg = await saveOnce(makeOutput());

    expect(fetchMock).not.toHaveBeenCalled();
    expect(projectSummaryOf(arg).batteryReviewStatus).toBe("unavailable");
    expect(batteryReviewCaveat(projectSummaryOf(arg).batteryReviewStatus)).toContain(
      "not available",
    );
  });

  it("fails closed to 'unavailable' when the battery read is not 2xx", async () => {
    const fetchMock = stubBatteryFetch("404");
    const arg = await saveOnce(makeOutput({ batteryId: "812" }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(projectSummaryOf(arg).batteryReviewStatus).toBe("unavailable");
  });
});

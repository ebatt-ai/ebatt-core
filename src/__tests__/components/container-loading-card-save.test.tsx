// @vitest-environment jsdom
/**
 * Tests for EBATT-215 Sprint 5 Phase 3 — ContainerLoadingPlanCard Save CTA.
 *
 * Three Vitest cases per plan §5 Phase 3:
 *   1. shows Save button when project is active and shouldSuggestSave !== false
 *   2. hides Save button when no active project (not merely disabled)
 *   3. clicking Save calls saveDeliverable with docType 'CONTAINER'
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

import { ContainerLoadingPlanCard } from "@/components/ai/cards/container-loading-card";
import type { ContainerLoadingPlanOutput } from "@/components/ai/cards/container-loading-card";
import { ChatActionProvider } from "@/components/ai/ChatActionContext";
import { renderText, RENDER_TIMEOUT_MS } from "../reports/pdf-render-harness";

function renderCard(
  data: ContainerLoadingPlanOutput,
  isAuthenticated = true,
): ReturnType<typeof render> {
  return render(
    <ChatActionProvider
      value={{ sendMessage: async () => {}, isAuthenticated }}
    >
      <ContainerLoadingPlanCard data={data} />
    </ChatActionProvider>,
  );
}

// ----- Fixtures -----------------------------------------------------------

function makeOutput(
  overrides: Partial<ContainerLoadingPlanOutput> = {},
): ContainerLoadingPlanOutput {
  return {
    workflowId: "wf-1",
    containerType: "40ft HC",
    containersRequired: 1,
    palletsPerContainer: 20,
    totalPallets: 18,
    batteriesPerPallet: 24,
    totalBatteriesLoaded: 432,
    stackingLevels: 3,
    batteryGrid: "6x4",
    volumeUtilization: 87.5,
    weightUtilization: 72.3,
    documentsReady: ["container_loading_plan"],
    summary: "Container loading plan ready for 432 batteries in 1x 40ft HC.",
    ...overrides,
  };
}

beforeEach(() => {
  saveDeliverableMock.mockReset();
  saveDeliverableMock.mockResolvedValue({
    docRegisterId: "reg-1",
    docVersionId: "ver-1",
    revisionLetter: "A",
    docNumber: "PRJ-ABC123-CONTAINER-001",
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

describe("ContainerLoadingPlanCard — Save button gating", () => {
  it("shows Save to Project button when authenticated and shouldSuggestSave !== false", () => {
    mockProject = { id: "proj-1", name: "DC-ALPHA" };
    renderCard(makeOutput(), true);
    expect(
      screen.getByRole("button", { name: /Save to Project/i }),
    ).toBeInTheDocument();
  });

  // #47: authed users without a project still see Save (hook bootstraps default).
  it("shows Save to Project button when authenticated with no project", () => {
    mockProject = null;
    renderCard(makeOutput(), true);
    expect(
      screen.getByRole("button", { name: /Save to Project/i }),
    ).toBeInTheDocument();
  });

  it("hides Save button when unauthenticated", () => {
    mockProject = null;
    renderCard(makeOutput(), false);
    expect(
      screen.queryByRole("button", { name: /Save to Project/i }),
    ).not.toBeInTheDocument();
  });
});

describe("ContainerLoadingPlanCard — Save click wiring", () => {
  it("clicking Save calls saveDeliverable with docType CONTAINER", async () => {
    mockProject = { id: "proj-1", name: "DC-ALPHA" };
    renderCard(makeOutput(), true);

    const btn = screen.getByRole("button", { name: /Save to Project/i });
    fireEvent.click(btn);

    await waitFor(() => {
      expect(saveDeliverableMock).toHaveBeenCalledTimes(1);
    });
    expect(saveDeliverableMock).toHaveBeenCalledWith(
      expect.objectContaining({
        docType: "CONTAINER",
      }),
    );
  });
});

/**
 * EBATT-719 Sprint 3 (A5, spec test case 11–14): the placeholder PDF prints the
 * review caveat for the catalogue battery the tool used, read at Save time.
 * Proven by a REAL render — the placeholder prints the sentence itself and no
 * other suite covers it. Assertions are prefix-level: the sentence wraps, and
 * `normalizePdfText` cannot undo a hyphen break (D14/D23).
 */
describe("ContainerLoadingPlanCard — battery review caveat in the saved PDF (EBATT-719)", () => {
  type BatteryAnswer = "unreviewed" | "verified" | "flagged";

  function stubBatteryFetch(answer: BatteryAnswer): ReturnType<typeof vi.fn> {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(
        JSON.stringify({ success: true, result: { battery: { review_status: answer } } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    global.fetch = fetchMock as unknown as typeof global.fetch;
    return fetchMock;
  }

  async function savedElement(data: ContainerLoadingPlanOutput): Promise<React.ReactElement> {
    renderCard(data, true);
    fireEvent.click(screen.getByRole("button", { name: /Save to Project/i }));
    await waitFor(() => expect(saveDeliverableMock).toHaveBeenCalledTimes(1));
    const arg = saveDeliverableMock.mock.calls[0][0] as { pdfComponent: React.ReactElement };
    return arg.pdfComponent;
  }

  /**
   * Restore the real fetch BEFORE rendering. @react-pdf's yoga layout loads its
   * wasm asynchronously through fetch, and the stub answers every URL with JSON;
   * left in place the render aborts with "expected magic word ... found {\"su"
   * (measured in this suite). The fetch assertions above have already run.
   */
  async function renderWithRealFetch(element: React.ReactElement): Promise<string> {
    global.fetch = realFetch;
    return renderText(element as never);
  }

  it(
    "prints the caveat sentence in the saved PDF for a flagged catalogue battery",
    async () => {
      const fetchMock = stubBatteryFetch("flagged");
      const element = await savedElement(makeOutput({ batteryId: "812" }));

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(String(fetchMock.mock.calls[0][0])).toBe("/api/v1/batteries/812");
      const text = await renderWithRealFetch(element);
      expect(text).toContain("Battery data review status: flagged");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "prints no caveat for a verified catalogue battery",
    async () => {
      const fetchMock = stubBatteryFetch("verified");
      const element = await savedElement(makeOutput({ batteryId: "812" }));

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const text = await renderWithRealFetch(element);
      expect(text).not.toContain("Battery data review status");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "fails closed to 'not available' without a request when the output has no batteryId key (A5)",
    async () => {
      const fetchMock = stubBatteryFetch("flagged");
      const element = await savedElement(makeOutput());

      expect(fetchMock).not.toHaveBeenCalled();
      const text = await renderWithRealFetch(element);
      expect(text).toContain("Battery data review status: not available");
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "makes no request and prints no caveat for an explicit null battery id",
    async () => {
      const fetchMock = stubBatteryFetch("flagged");
      const element = await savedElement(makeOutput({ batteryId: null }));

      expect(fetchMock).not.toHaveBeenCalled();
      const text = await renderWithRealFetch(element);
      expect(text).not.toContain("Battery data review status");
    },
    RENDER_TIMEOUT_MS,
  );
});

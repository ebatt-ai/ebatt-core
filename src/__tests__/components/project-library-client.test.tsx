// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  waitFor,
  cleanup,
  fireEvent,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

// --- Mocks ---

type Summary = {
  id: string;
  name: string;
  application: string | null;
  projectType: "battery" | "hybrid";
  stage: number;
  updatedAt: string;
  archivedAt: string | null;
};

const mockActivate = vi.fn(async (_id: string) => {});
const mockDeactivate = vi.fn(() => {});
const mockArchiveActive = vi.fn(async () => {});
const mockListProjects = vi.fn(async (_opts?: unknown) => [] as Summary[]);

let mockProject: { id: string } | null = null;

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: mockProject,
    status: mockProject ? "ready" : "idle",
    error: null,
    activate: mockActivate,
    deactivate: mockDeactivate,
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    createProject: vi.fn(),
    archiveActive: mockArchiveActive,
    listProjects: mockListProjects,
  }),
}));

const mockRouterPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockRouterPush,
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

import ProjectLibraryClient from "@/app/projects/ProjectLibraryClient";

const makeSummary = (partial: Partial<Summary> & { id: string; name: string }): Summary => ({
  application: "telecom",
  projectType: "battery",
  stage: 2,
  updatedAt: "2026-04-18T12:00:00Z",
  archivedAt: null,
  ...partial,
});

describe("ProjectLibraryClient", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    mockProject = null;
    mockListProjects.mockResolvedValue([]);
    global.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ success: true, result: {} }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    ) as unknown as typeof fetch;
  });

  afterEach(() => {
    cleanup();
    global.fetch = originalFetch;
  });

  it("renders active-tab rows with name, stage, and application", async () => {
    mockListProjects.mockResolvedValue([
      makeSummary({ id: "p1", name: "Alpha Site", stage: 3, application: "telecom" }),
      makeSummary({ id: "p2", name: "Beta Site", stage: 5, application: "substation" }),
      makeSummary({ id: "p3", name: "Gamma Site", stage: 1, application: "data_center" }),
    ]);

    render(<ProjectLibraryClient />);

    await waitFor(() => {
      expect(screen.getByText("Alpha Site")).toBeInTheDocument();
    });
    expect(screen.getByText("Beta Site")).toBeInTheDocument();
    expect(screen.getByText("Gamma Site")).toBeInTheDocument();
    expect(screen.getByText(/Stage 3/)).toBeInTheDocument();
    expect(screen.getByText(/Stage 5/)).toBeInTheDocument();
    expect(screen.getByText(/telecom/i)).toBeInTheDocument();
    expect(mockListProjects).toHaveBeenCalled();
  });

  it("archive flow PATCHes archivedAt and removes the row optimistically", async () => {
    mockListProjects.mockResolvedValue([
      makeSummary({ id: "p1", name: "Alpha Site" }),
      makeSummary({ id: "p2", name: "Beta Site" }),
    ]);

    render(<ProjectLibraryClient />);

    await waitFor(() => {
      expect(screen.getByText("Beta Site")).toBeInTheDocument();
    });

    const archiveButtons = screen.getAllByRole("button", { name: /^Archive$/ });
    expect(archiveButtons).toHaveLength(2);
    fireEvent.click(archiveButtons[1]);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalled();
    });
    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/projects/p2");
    expect(init.method).toBe("PATCH");
    const body = JSON.parse(init.body as string);
    expect(typeof body.archivedAt).toBe("string");
    expect(body.archivedAt.length).toBeGreaterThan(0);

    await waitFor(() => {
      expect(screen.queryByText("Beta Site")).not.toBeInTheDocument();
    });
    expect(screen.getByText("Alpha Site")).toBeInTheDocument();
  });

  it("rename flow PATCHes name and updates the cell", async () => {
    mockListProjects.mockResolvedValue([
      makeSummary({ id: "p1", name: "Old Name" }),
    ]);

    render(<ProjectLibraryClient />);

    await waitFor(() => {
      expect(screen.getByText("Old Name")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Rename/i }));

    const input = await screen.findByRole("textbox");
    fireEvent.change(input, { target: { value: "New Name" } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter" });

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalled();
    });
    const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/projects/p1");
    expect(init.method).toBe("PATCH");
    const body = JSON.parse(init.body as string);
    expect(body.name).toBe("New Name");

    await waitFor(() => {
      expect(screen.getByText("New Name")).toBeInTheDocument();
    });
  });

  // --- EBATT-280 S2: per-tab counts in the tab labels ---

  it("tab labels show live per-tab counts on initial load (Active (2) / Archived (1))", async () => {
    mockListProjects.mockResolvedValue([
      makeSummary({ id: "p1", name: "Alpha Site", archivedAt: null }),
      makeSummary({ id: "p2", name: "Beta Site", archivedAt: null }),
      makeSummary({
        id: "p3",
        name: "Gamma Site",
        archivedAt: "2026-05-01T00:00:00.000Z",
      }),
    ]);

    render(<ProjectLibraryClient />);

    await waitFor(() => {
      expect(screen.getByText("Alpha Site")).toBeInTheDocument();
    });

    expect(screen.getByTestId("tab-active")).toHaveTextContent("Active (2)");
    expect(screen.getByTestId("tab-archived")).toHaveTextContent("Archived (1)");
    // Loads all rows once (includeArchived) rather than a tab-scoped call.
    expect(mockListProjects).toHaveBeenCalledWith(
      expect.objectContaining({ includeArchived: true }),
    );
  });

  it("archiving an active row shifts both counts without a refetch", async () => {
    mockListProjects.mockResolvedValue([
      makeSummary({ id: "p1", name: "Alpha Site", archivedAt: null }),
      makeSummary({ id: "p2", name: "Beta Site", archivedAt: null }),
      makeSummary({
        id: "p3",
        name: "Gamma Site",
        archivedAt: "2026-05-01T00:00:00.000Z",
      }),
    ]);

    render(<ProjectLibraryClient />);

    await waitFor(() => {
      expect(screen.getByText("Beta Site")).toBeInTheDocument();
    });
    expect(screen.getByTestId("tab-active")).toHaveTextContent("Active (2)");
    expect(screen.getByTestId("tab-archived")).toHaveTextContent("Archived (1)");

    const callsBefore = mockListProjects.mock.calls.length;
    const archiveButtons = screen.getAllByRole("button", { name: /^Archive$/ });
    fireEvent.click(archiveButtons[0]);

    await waitFor(() => {
      expect(screen.getByTestId("tab-active")).toHaveTextContent("Active (1)");
    });
    expect(screen.getByTestId("tab-archived")).toHaveTextContent("Archived (2)");
    // No reload was triggered by the archive (counts derived from allRows).
    expect(mockListProjects.mock.calls.length).toBe(callsBefore);
  });

  it("counts roll back when the archive PATCH fails", async () => {
    mockListProjects.mockResolvedValue([
      makeSummary({ id: "p1", name: "Alpha Site", archivedAt: null }),
      makeSummary({ id: "p2", name: "Beta Site", archivedAt: null }),
    ]);
    global.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ error: "forbidden" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      }),
    ) as unknown as typeof fetch;

    render(<ProjectLibraryClient />);

    await waitFor(() => {
      expect(screen.getByTestId("tab-active")).toHaveTextContent("Active (2)");
    });

    fireEvent.click(screen.getAllByRole("button", { name: /^Archive$/ })[0]);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalled();
    });
    // After the failed PATCH the optimistic flip is reverted → counts restored.
    await waitFor(() => {
      expect(screen.getByTestId("tab-active")).toHaveTextContent("Active (2)");
    });
    expect(screen.getByTestId("tab-archived")).toHaveTextContent("Archived (0)");
  });

  it("switching to the Archived tab shows archived rows while counts stay correct", async () => {
    mockListProjects.mockResolvedValue([
      makeSummary({ id: "p1", name: "Active One", archivedAt: null }),
      makeSummary({
        id: "p2",
        name: "Archived One",
        archivedAt: "2026-05-01T00:00:00.000Z",
      }),
    ]);

    render(<ProjectLibraryClient />);

    await waitFor(() => {
      expect(screen.getByText("Active One")).toBeInTheDocument();
    });
    expect(screen.queryByText("Archived One")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("tab-archived"));

    await waitFor(() => {
      expect(screen.getByText("Archived One")).toBeInTheDocument();
    });
    expect(screen.queryByText("Active One")).not.toBeInTheDocument();
    // Counts are tab-independent.
    expect(screen.getByTestId("tab-active")).toHaveTextContent("Active (1)");
    expect(screen.getByTestId("tab-archived")).toHaveTextContent("Archived (1)");
  });

  it("empty active tab renders 'Start your first project' CTA to /projects/new", async () => {
    mockListProjects.mockResolvedValue([]);

    render(<ProjectLibraryClient />);

    const link = await screen.findByRole("link", {
      name: /Start your first project/i,
    });
    expect(link).toHaveAttribute("href", "/projects/new");
  });
});

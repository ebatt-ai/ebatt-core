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
  projectCode: string | null;
  application: string | null;
  projectType: "battery" | "hybrid";
  stage: number;
  updatedAt: string;
  archivedAt: string | null;
};

const mockToastFault = vi.fn();

vi.mock("@/components/ui/ToastProvider", () => ({
  useToast: () => ({
    fault: mockToastFault,
    ok: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

const mockArchiveActive = vi.fn(async () => {});
const mockListProjects = vi.fn(async (_opts?: unknown) => [] as Summary[]);
let mockProject: { id: string } | null = null;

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
    archiveActive: mockArchiveActive,
    listProjects: mockListProjects,
  }),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: React.ReactNode;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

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

import CosmicProjectLibraryClient from "@/app/projects/CosmicProjectLibraryClient";

const makeSummary = (
  partial: Partial<Summary> & { id: string; name: string },
): Summary => ({
  projectCode: null,
  application: "telecom",
  projectType: "battery",
  stage: 3,
  updatedAt: "2026-04-18T12:00:00Z",
  archivedAt: null,
  ...partial,
});

describe("CosmicProjectLibraryClient", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    mockProject = null;
    mockListProjects.mockResolvedValue([]);
    global.fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    ) as unknown as typeof fetch;
  });

  afterEach(() => {
    cleanup();
    global.fetch = originalFetch;
  });

  it("renders both tab testids (tab-active, tab-archived)", async () => {
    render(<CosmicProjectLibraryClient />);
    await waitFor(() => {
      expect(screen.getByTestId("tab-active")).toBeInTheDocument();
      expect(screen.getByTestId("tab-archived")).toBeInTheDocument();
    });
  });

  it("stat strip: activeCount and avgStage computed from rows; openQuotesCount renders em-dash", async () => {
    mockListProjects.mockResolvedValue([
      makeSummary({ id: "p1", name: "Alpha", stage: 3, archivedAt: null }),
      makeSummary({ id: "p2", name: "Beta", stage: 5, archivedAt: null }),
      makeSummary({ id: "p3", name: "Gamma", stage: 7, archivedAt: null }),
    ]);

    render(<CosmicProjectLibraryClient />);

    await waitFor(() => {
      expect(screen.getByText("Alpha")).toBeInTheDocument();
    });

    // activeCount = 3
    expect(screen.getByText("3")).toBeInTheDocument();
    // avgStage = (3+5+7)/3 = 5.0
    expect(screen.getByText("5.0")).toBeInTheDocument();
    // openQuotesCount cell renders em-dash
    const emDashes = screen.getAllByText("—");
    expect(emDashes.length).toBeGreaterThanOrEqual(1);
  });

  it("tab labels show per-tab counts (Active (3) / Archived (2))", async () => {
    mockListProjects.mockResolvedValue([
      makeSummary({ id: "a1", name: "Active 1", archivedAt: null }),
      makeSummary({ id: "a2", name: "Active 2", archivedAt: null }),
      makeSummary({ id: "a3", name: "Active 3", archivedAt: null }),
      makeSummary({ id: "z1", name: "Arch 1", archivedAt: "2026-05-01T00:00:00.000Z" }),
      makeSummary({ id: "z2", name: "Arch 2", archivedAt: "2026-05-02T00:00:00.000Z" }),
    ]);

    render(<CosmicProjectLibraryClient />);

    await waitFor(() => {
      expect(screen.getByText("Active 1")).toBeInTheDocument();
    });

    expect(screen.getByTestId("tab-active")).toHaveTextContent("Active (3)");
    expect(screen.getByTestId("tab-archived")).toHaveTextContent("Archived (2)");
  });

  it("clicking Archived tab shows archived rows and hides active rows", async () => {
    mockListProjects.mockResolvedValue([
      makeSummary({ id: "p1", name: "Active One", archivedAt: null }),
      makeSummary({
        id: "p2",
        name: "Archived One",
        archivedAt: "2026-05-01T00:00:00.000Z",
      }),
    ]);

    render(<CosmicProjectLibraryClient />);

    await waitFor(() => {
      expect(screen.getByText("Active One")).toBeInTheDocument();
    });

    expect(screen.queryByText("Archived One")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("tab-archived"));

    await waitFor(() => {
      expect(screen.getByText("Archived One")).toBeInTheDocument();
    });
    expect(screen.queryByText("Active One")).not.toBeInTheDocument();
  });

  it("empty active list shows Plate with border-dashed and 'Start your first project' link", async () => {
    mockListProjects.mockResolvedValue([]);

    render(<CosmicProjectLibraryClient />);

    const link = await screen.findByRole("link", {
      name: /Start your first project/i,
    });
    expect(link).toHaveAttribute("href", "/projects/new");

    // The link should be inside a border-dashed container (Plate)
    const plate = link.closest(".border-dashed");
    expect(plate).not.toBeNull();
  });

  it("'+ New project' button links to /projects/new", async () => {
    render(<CosmicProjectLibraryClient />);

    await waitFor(() => {
      const links = screen.getAllByRole("link", { name: /\+ New project/i });
      const newLink = links.find((l) => l.getAttribute("href") === "/projects/new");
      expect(newLink).toBeDefined();
    });
  });

  it("calls toast.fault when archive PATCH fails", async () => {
    mockListProjects.mockResolvedValue([
      makeSummary({ id: "p1", name: "Alpha", archivedAt: null }),
    ]);

    global.fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "forbidden" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }),
    ) as unknown as typeof fetch;

    render(<CosmicProjectLibraryClient />);

    await waitFor(() => {
      expect(screen.getByText("Alpha")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Archive/i }));

    await waitFor(() => {
      expect(mockToastFault).toHaveBeenCalledWith(
        expect.stringMatching(/archive/i),
      );
    });
  });
});

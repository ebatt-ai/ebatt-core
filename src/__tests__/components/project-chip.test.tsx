// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

// --- Mocks ---

type MockProject = {
  id: string;
  name: string;
  stage: number;
  primaryConversationId?: string | null;
} | null;

let mockProject: MockProject = null;
const mockActivate = vi.fn(async (_id: string) => {});
const mockDeactivate = vi.fn(() => {});
const mockListProjects = vi.fn(async (_opts?: unknown) => [] as Array<{
  id: string;
  name: string;
  stage: number;
}>);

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
    archiveActive: vi.fn(),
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

import ProjectChip from "@/components/ai/ProjectChip";

describe("ProjectChip", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockProject = null;
    mockListProjects.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
  });

  it("renders empty state when no project is active", () => {
    mockProject = null;
    render(<ProjectChip />);
    expect(screen.getByTestId("project-chip-empty")).toBeInTheDocument();
    expect(screen.getByText(/Start a project/i)).toBeInTheDocument();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("navigates to /projects/new when empty-state button is clicked", () => {
    mockProject = null;
    render(<ProjectChip />);

    fireEvent.click(screen.getByTestId("project-chip-empty"));

    expect(mockRouterPush).toHaveBeenCalledWith("/projects/new");
    expect(mockRouterPush).toHaveBeenCalledTimes(1);
  });

  it("renders active project name and stage when a project is active", () => {
    mockProject = {
      id: "proj-1",
      name: "Northland BTS #42",
      stage: 4,
      primaryConversationId: null,
    };
    render(<ProjectChip />);
    expect(screen.getByTestId("project-chip")).toBeInTheDocument();
    expect(screen.getByText(/Northland BTS #42/)).toBeInTheDocument();
    expect(screen.getByText(/Stage 4/)).toBeInTheDocument();
  });

  it("opens dropdown and calls listProjects when chip is clicked", async () => {
    mockProject = {
      id: "proj-1",
      name: "Active Project",
      stage: 2,
      primaryConversationId: "conv-abc",
    };
    mockListProjects.mockResolvedValue([
      { id: "proj-2", name: "Other Project", stage: 3 },
    ]);
    render(<ProjectChip />);

    const chipButton = screen.getByRole("button", { name: /Active Project/ });
    fireEvent.click(chipButton);

    await waitFor(() => {
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });
    expect(mockListProjects).toHaveBeenCalledWith({ limit: 5 });
    await waitFor(() => {
      expect(screen.getByText(/Other Project/)).toBeInTheDocument();
    });
  });

  it("calls activate when a recent project is clicked", async () => {
    mockProject = {
      id: "proj-1",
      name: "Active Project",
      stage: 2,
      primaryConversationId: "conv-abc",
    };
    mockListProjects.mockResolvedValue([
      { id: "proj-2", name: "Other Project", stage: 3 },
    ]);
    render(<ProjectChip />);

    fireEvent.click(screen.getByRole("button", { name: /Active Project/ }));
    await waitFor(() => {
      expect(screen.getByText(/Other Project/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Other Project/ }));
    expect(mockActivate).toHaveBeenCalledWith("proj-2");
  });

  it("calls deactivate when Clear active project is clicked", async () => {
    mockProject = {
      id: "proj-1",
      name: "Active Project",
      stage: 2,
      primaryConversationId: "conv-abc",
    };
    mockListProjects.mockResolvedValue([]);
    render(<ProjectChip />);

    fireEvent.click(screen.getByRole("button", { name: /Active Project/ }));
    await waitFor(() => {
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Clear active project/i }));
    expect(mockDeactivate).toHaveBeenCalled();
  });

  it("closes dropdown on outside click", async () => {
    mockProject = {
      id: "proj-1",
      name: "Active Project",
      stage: 2,
      primaryConversationId: "conv-abc",
    };
    mockListProjects.mockResolvedValue([]);
    render(
      <div>
        <ProjectChip />
        <div data-testid="outside">outside element</div>
      </div>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Active Project/ }));
    await waitFor(() => {
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });

    fireEvent.mouseDown(screen.getByTestId("outside"));
    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });
  });
});

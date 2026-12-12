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

type MockProject = {
  id: string;
  name: string;
  stage: number;
  primaryConversationId?: string | null;
} | null;

let mockProject: MockProject = null;
const mockActivate = vi.fn(async (_id: string) => {});
const mockDeactivate = vi.fn(() => {});
const mockListProjects = vi.fn(
  async (_opts?: unknown) =>
    [] as Array<{ id: string; name: string; stage: number }>,
);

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

import ProjectSwitcher from "@/components/project-library/ProjectSwitcher";

describe("ProjectSwitcher", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockProject = null;
    mockListProjects.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
  });

  // --- Topnav variant ---

  it("topnav: renders empty state testid when no project active", () => {
    mockProject = null;
    render(<ProjectSwitcher variant="topnav" />);
    expect(screen.getByTestId("project-nav-chip-empty")).toBeInTheDocument();
  });

  it("topnav: renders active pill with project name and stage", () => {
    mockProject = {
      id: "p1",
      name: "Substation Alpha",
      stage: 5,
      primaryConversationId: null,
    };
    render(<ProjectSwitcher variant="topnav" />);
    expect(screen.getByTestId("project-nav-chip")).toBeInTheDocument();
    expect(screen.getByText(/Substation Alpha/)).toBeInTheDocument();
    expect(screen.getByText(/Stage 5/)).toBeInTheDocument();
  });

  it("topnav: click opens dropdown and calls listProjects({ limit: 5 })", async () => {
    mockProject = {
      id: "p1",
      name: "Active",
      stage: 2,
      primaryConversationId: null,
    };
    mockListProjects.mockResolvedValue([
      { id: "p2", name: "Recent One", stage: 3 },
    ]);
    render(<ProjectSwitcher variant="topnav" />);

    fireEvent.click(screen.getByRole("button", { name: /Active/ }));

    await waitFor(() => {
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });
    expect(mockListProjects).toHaveBeenCalledWith({ limit: 5 });
    await waitFor(() => {
      expect(screen.getByText(/Recent One/)).toBeInTheDocument();
    });
  });

  it("topnav: 'See all projects →' renders a link to /projects", async () => {
    mockProject = {
      id: "p1",
      name: "Active",
      stage: 2,
      primaryConversationId: null,
    };
    mockListProjects.mockResolvedValue([]);
    render(<ProjectSwitcher variant="topnav" />);

    fireEvent.click(screen.getByRole("button", { name: /Active/ }));
    await waitFor(() => {
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });

    const seeAll = screen.getByRole("link", { name: /See all projects/i });
    expect(seeAll).toHaveAttribute("href", "/projects");
  });

  it("topnav: clicking a recent item calls activate(id)", async () => {
    mockProject = {
      id: "p1",
      name: "Active",
      stage: 2,
      primaryConversationId: null,
    };
    mockListProjects.mockResolvedValue([
      { id: "p2", name: "Other Project", stage: 3 },
    ]);
    render(<ProjectSwitcher variant="topnav" />);

    fireEvent.click(screen.getByRole("button", { name: /Active/ }));
    await waitFor(() => {
      expect(screen.getByText(/Other Project/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Other Project/ }));
    expect(mockActivate).toHaveBeenCalledWith("p2");
  });

  // --- Chat variant ---

  it("chat: preserves data-testids 'project-chip' and 'project-chip-empty'", () => {
    mockProject = null;
    const { rerender } = render(<ProjectSwitcher variant="chat" />);
    expect(screen.getByTestId("project-chip-empty")).toBeInTheDocument();

    mockProject = {
      id: "p1",
      name: "Chat Active",
      stage: 1,
      primaryConversationId: null,
    };
    rerender(<ProjectSwitcher variant="chat" />);
    expect(screen.getByTestId("project-chip")).toBeInTheDocument();
  });

  it("chat: shows 'Clear active project' footer; topnav does not", async () => {
    mockProject = {
      id: "p1",
      name: "Active",
      stage: 2,
      primaryConversationId: null,
    };
    mockListProjects.mockResolvedValue([]);

    // Chat variant — footer visible, and clicking it calls deactivate.
    const { unmount } = render(<ProjectSwitcher variant="chat" />);
    fireEvent.click(screen.getByRole("button", { name: /Active/ }));
    await waitFor(() => {
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });
    const clearBtn = screen.getByRole("button", {
      name: /Clear active project/i,
    });
    expect(clearBtn).toBeInTheDocument();
    fireEvent.click(clearBtn);
    expect(mockDeactivate).toHaveBeenCalled();
    unmount();
    cleanup();

    // Topnav variant — footer absent.
    render(<ProjectSwitcher variant="topnav" />);
    fireEvent.click(screen.getByRole("button", { name: /Active/ }));
    await waitFor(() => {
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });
    expect(
      screen.queryByRole("button", { name: /Clear active project/i }),
    ).not.toBeInTheDocument();
  });

  // #43, #44: chip must truncate name + separator + stage as a single unit
  // (no sibling span for separator that can wrap), and expose the full name
  // via a title attribute for accessibility/hover discovery.
  it("chip button has a title attribute equal to the full project name (#43)", () => {
    mockProject = {
      id: "p1",
      name: "A VERY long project name that should truncate and tooltip",
      stage: 5,
      primaryConversationId: null,
    };
    render(<ProjectSwitcher variant="topnav" />);

    const button = screen.getByRole("button", { name: /A VERY long/ });
    expect(button).toHaveAttribute(
      "title",
      "A VERY long project name that should truncate and tooltip",
    );
  });

  it("chip name + separator + stage share a single truncating span, no sibling separator (#43 #44)", () => {
    mockProject = {
      id: "p1",
      name: "Test 48V 500W 8h",
      stage: 4,
      primaryConversationId: null,
    };
    render(<ProjectSwitcher variant="topnav" />);

    const stageText = screen.getByText(/Stage 4/);
    // The "Stage 4" text must live inside a span whose nearest ancestor span
    // carries the `truncate` class (single flow) — not inside its own flex
    // sibling that could wrap when the parent shrinks.
    const truncatingParent = stageText.closest("span.truncate");
    expect(truncatingParent).not.toBeNull();
    // Full project name must live in the SAME truncating span (not a
    // cousin span that could wrap separately).
    expect(truncatingParent?.textContent).toContain("Test 48V 500W 8h");
    expect(truncatingParent?.textContent).toContain("Stage 4");
  });

  // #43 follow-up: the truncating span must carry `min-w-0` so the flex
  // parent (button) can actually shrink it below its content size and let
  // `truncate` engage. Without `min-w-0`, flex items default to
  // min-width: auto and refuse to shrink below their text width, bypassing
  // the button's max-w-[280px] cap and clipping trailing characters.
  it("truncating span carries min-w-0 so flex parent can shrink it (#43)", () => {
    mockProject = {
      id: "p1",
      name: "Test 48V 500W 8h",
      stage: 4,
      primaryConversationId: null,
    };
    render(<ProjectSwitcher variant="topnav" />);

    const stageText = screen.getByText(/Stage 4/);
    const truncatingParent = stageText.closest("span.truncate");
    expect(truncatingParent).not.toBeNull();
    expect(truncatingParent?.classList.contains("min-w-0")).toBe(true);
  });

  it("dropdown list item separator span has whitespace-nowrap so · stays attached to Stage N (#44)", async () => {
    mockProject = {
      id: "p1",
      name: "Active",
      stage: 2,
      primaryConversationId: null,
    };
    mockListProjects.mockResolvedValue([
      {
        id: "p2",
        name: "A very long project name that will wrap onto another line",
        stage: 3,
      },
    ]);
    render(<ProjectSwitcher variant="topnav" />);

    fireEvent.click(screen.getByRole("button", { name: /Active/ }));
    await waitFor(() => {
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByText(/Stage 3/)).toBeInTheDocument();
    });

    const stageSpan = screen.getByText(/· Stage 3/);
    expect(stageSpan.tagName).toBe("SPAN");
    expect(stageSpan).toHaveClass("whitespace-nowrap");
  });

  it("outside-click dismisses dropdown (both variants)", async () => {
    mockProject = {
      id: "p1",
      name: "Active",
      stage: 2,
      primaryConversationId: null,
    };
    mockListProjects.mockResolvedValue([]);

    const { unmount } = render(
      <div>
        <ProjectSwitcher variant="topnav" />
        <div data-testid="outside-topnav">outside</div>
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Active/ }));
    await waitFor(() => {
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });
    fireEvent.mouseDown(screen.getByTestId("outside-topnav"));
    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });
    unmount();
    cleanup();

    render(
      <div>
        <ProjectSwitcher variant="chat" />
        <div data-testid="outside-chat">outside</div>
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Active/ }));
    await waitFor(() => {
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });
    fireEvent.mouseDown(screen.getByTestId("outside-chat"));
    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });
  });
});

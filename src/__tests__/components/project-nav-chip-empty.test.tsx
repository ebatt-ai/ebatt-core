// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

// next/link -> plain anchor so `href` is assertable in jsdom.
vi.mock("next/link", () => ({
  __esModule: true,
  default: ({
    children,
    href,
    ...rest
  }: {
    children: React.ReactNode;
    href: string;
  }) => React.createElement("a", { href, ...rest }, children),
}));

// Stub ProjectSwitcher so the active-project case is isolated from the
// switcher's own useProjectContext/useRouter/fetch surface.
vi.mock("@/components/project-library/ProjectSwitcher", () => ({
  __esModule: true,
  default: () =>
    React.createElement("div", { "data-testid": "project-switcher-stub" }),
}));

import ProjectNavChip from "@/components/layout/ProjectNavChip";
import {
  ProjectCtx,
  type ProjectContextValue,
  type ProviderStatus,
} from "@/contexts/ProjectContextProvider";
import type { ProjectContext } from "@/lib/project-context/types";

/** Minimal typed ProjectContextValue for the chip's `status`/`project` reads. */
function makeCtx(
  status: ProviderStatus,
  project: ProjectContext | null,
): ProjectContextValue {
  return {
    project,
    status,
    error: null,
    activate: vi.fn(),
    deactivate: vi.fn(),
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    advanceStage: vi.fn(),
    createProject: vi.fn(),
    archiveActive: vi.fn(),
    listProjects: vi.fn(),
  };
}

const activeProject = {
  id: "p1",
  name: "Demo Project",
  stage: 1,
} as unknown as ProjectContext;

describe("EBATT-321 Sprint 3 — ProjectNavChip authenticated empty state", () => {
  afterEach(() => {
    cleanup();
  });

  it("case 1 — authed + idle + no project renders a 'Pick a project' link to /projects", () => {
    render(
      <ProjectCtx.Provider value={makeCtx("idle", null)}>
        <ProjectNavChip authed={true} />
      </ProjectCtx.Provider>,
    );
    const link = screen.getByTestId("project-nav-chip-pick");
    expect(link).toBeInTheDocument();
    expect(link).toHaveAttribute("href", "/projects");
    expect(link).toHaveTextContent("Pick a project");
  });

  it("case 2 — anonymous (authed=false) + idle + no project renders nothing", () => {
    render(
      <ProjectCtx.Provider value={makeCtx("idle", null)}>
        <ProjectNavChip authed={false} />
      </ProjectCtx.Provider>,
    );
    expect(screen.queryByTestId("project-nav-chip-pick")).toBeNull();
    expect(screen.queryByTestId("project-switcher-stub")).toBeNull();
  });

  it("case 3 — active project renders the switcher chip; pick affordance absent regardless of authed", () => {
    render(
      <ProjectCtx.Provider value={makeCtx("ready", activeProject)}>
        <ProjectNavChip authed={false} />
      </ProjectCtx.Provider>,
    );
    expect(screen.getByTestId("project-switcher-stub")).toBeInTheDocument();
    expect(screen.queryByTestId("project-nav-chip-pick")).toBeNull();
  });

  it("case 4 — no provider in the tree renders nothing", () => {
    render(<ProjectNavChip authed={true} />);
    expect(screen.queryByTestId("project-nav-chip-pick")).toBeNull();
    expect(screen.queryByTestId("project-switcher-stub")).toBeNull();
  });
});

// @vitest-environment jsdom
/**
 * EBATT-604 — "Save to a project" → New project, with the REAL ProjectCreateModal
 * (the EBATT-328 suite stubs it). Pins: one dialog at a time, the create form
 * portalled to document.body, prefill + focus from the filter, the no-match
 * create button, create → pick(newId), and Cancel/ESC returning to the picker.
 * Fixed literals only — no time, no randomness.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { ProjectContext, ProjectContextSummary } from "@/lib/project-context/types";
import { ToastProvider } from "@/components/ui/ToastProvider";
import { AttachToProjectModal } from "../AttachToProjectModal";

// Stable references: the picker's fetch effect depends on `listProjects`.
const { mockListProjects, mockActivate, mockCreateProject } = vi.hoisted(() => ({
  mockListProjects: vi.fn<(opts?: unknown) => Promise<ProjectContextSummary[]>>(),
  mockActivate: vi.fn<(id: string) => Promise<void>>(),
  mockCreateProject: vi.fn<(name: string, patch?: unknown) => Promise<ProjectContext>>(),
}));

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    listProjects: mockListProjects,
    activate: mockActivate,
    createProject: mockCreateProject,
  }),
}));

vi.mock("lucide-react", () => ({
  X: (props: Record<string, unknown>) => React.createElement("svg", { "data-testid": "x-icon", ...props }),
}));

function row(id: string, name: string): ProjectContextSummary {
  return {
    id,
    name,
    projectCode: null,
    application: null,
    projectType: "battery",
    stage: 1,
    updatedAt: "2026-07-18T00:00:00.000Z",
    archivedAt: null,
  };
}

const onClose = vi.fn();
const onAttached = vi.fn();

async function openCreate(filterText: string, via = "attach-new-project"): Promise<void> {
  render(
    <ToastProvider>
      <div data-testid="host">
        <AttachToProjectModal open onClose={onClose} onAttached={onAttached} />
      </div>
    </ToastProvider>,
  );
  fireEvent.change(await screen.findByTestId("attach-filter"), { target: { value: filterText } });
  fireEvent.click(screen.getByTestId(via));
}

beforeEach(() => {
  mockListProjects.mockResolvedValue([row("p-alpha", "Alpha"), row("p-beta", "Beta")]);
  mockActivate.mockResolvedValue();
  mockCreateProject.mockResolvedValue({ id: "new-proj-id", name: "Rectifiers-Test" } as ProjectContext);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AttachToProjectModal → create (EBATT-604)", () => {
  it("should show exactly one dialog, the create form on document.body, while creating", async () => {
    await openCreate("Rectifiers-Test");
    const dialogs = await screen.findAllByRole("dialog");
    expect(dialogs).toHaveLength(1);
    expect(dialogs[0]).toHaveAccessibleName("New Project");
    expect(dialogs[0].parentElement).toBe(document.body);
    expect(screen.getByTestId("host")).not.toContainElement(dialogs[0]);
  });

  it("should prefill the name with the trimmed filter and focus it", async () => {
    await openCreate("  Rectifiers-Test  ");
    const input = screen.getByLabelText("Project name");
    expect(input).toHaveValue("Rectifiers-Test");
    await waitFor(() => expect(input).toHaveFocus());
  });

  it("should offer Create project \"<text>\" only when the filter matches no project", async () => {
    render(
      <ToastProvider>
        <AttachToProjectModal open onClose={onClose} onAttached={onAttached} />
      </ToastProvider>,
    );
    const filter = await screen.findByTestId("attach-filter");
    fireEvent.change(filter, { target: { value: "alp" } });
    expect(screen.queryByTestId("attach-create-from-filter")).toBeNull();
    fireEvent.change(filter, { target: { value: "Rectifiers-Test" } });
    const btn = screen.getByTestId("attach-create-from-filter");
    expect(btn).toHaveTextContent('Create project "Rectifiers-Test"');
    fireEvent.click(btn);
    expect(screen.getByLabelText("Project name")).toHaveValue("Rectifiers-Test");
  });

  it("should create the project and attach it via pick(newId)", async () => {
    await openCreate("Rectifiers-Test", "attach-create-from-filter");
    fireEvent.click(screen.getByRole("button", { name: "Create Project" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    // EBATT-957: the application now defaults to empty ("Not specified"), so
    // a bare create sends no application key at all.
    expect(mockCreateProject).toHaveBeenCalledWith("Rectifiers-Test", {});
    expect(mockActivate).toHaveBeenCalledWith("new-proj-id");
    expect(onAttached).toHaveBeenCalledWith("new-proj-id");
  });

  it("should return to the picker with the filter kept on Cancel and on ESC", async () => {
    await openCreate("Rectifiers-Test");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("dialog", { name: "Save to a project" })).toBeInTheDocument();
    expect(screen.getByTestId("attach-filter")).toHaveValue("Rectifiers-Test");

    // (b) ESC in the form must not reach window, where the picker's ESC listener lives.
    fireEvent.click(screen.getByTestId("attach-new-project"));
    const windowEsc = vi.fn();
    window.addEventListener("keydown", windowEsc);
    try {
      fireEvent.keyDown(screen.getByLabelText("Project name"), { key: "Escape" });
      expect(await screen.findByRole("dialog", { name: "Save to a project" })).toBeInTheDocument();
      expect(windowEsc).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", windowEsc);
    }
    expect(onClose).not.toHaveBeenCalled();
  });
});

// @vitest-environment jsdom
/**
 * Tests for EBATT-328 Sprint 2 — AttachToProjectModal.
 *
 * Five deterministic cases per spec §5 Sprint 2 test cases 1-5 (fixed
 * literals, no time/random). `useProjectContext` is mocked to a
 * `{ listProjects, activate }` stub and `ProjectCreateModal` is stubbed to an
 * isolated "create" button so the unit stays independent of the real
 * create-project internals.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { ProjectContextSummary } from "@/lib/project-context/types";
import { AttachToProjectModal } from "../AttachToProjectModal";

const { mockListProjects, mockActivate } = vi.hoisted(() => ({
  mockListProjects: vi.fn<(opts?: unknown) => Promise<ProjectContextSummary[]>>(),
  mockActivate: vi.fn<(id: string) => Promise<void>>(),
}));

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    listProjects: mockListProjects,
    activate: mockActivate,
  }),
}));

// Stub ProjectCreateModal so the create case fires onCreated without exercising
// the real createProject/provider internals.
vi.mock("@/components/projects/ProjectCreateModal", () => ({
  default: ({
    open,
    onCreated,
  }: {
    open: boolean;
    onCreated?: (id: string) => void;
  }) =>
    open ? (
      <button data-testid="stub-create" onClick={() => onCreated?.("new-proj-id")}>
        create
      </button>
    ) : null,
}));

function row(id: string, name: string, projectCode: string | null = null): ProjectContextSummary {
  return {
    id,
    name,
    projectCode,
    application: null,
    projectType: "battery",
    stage: 1,
    updatedAt: "2026-07-18T00:00:00.000Z",
    archivedAt: null,
  };
}

afterEach(() => {
  cleanup();
  mockListProjects.mockReset();
  mockActivate.mockReset();
});

describe("AttachToProjectModal", () => {
  it("fetches with a limit and renders the recent projects (≤5) on open", async () => {
    mockListProjects.mockResolvedValue([
      row("p1", "Alpha"),
      row("p2", "Beta"),
      row("p3", "Gamma"),
      row("p4", "Delta"),
      row("p5", "Epsilon"),
      row("p6", "Zeta"),
    ]);

    render(<AttachToProjectModal open onClose={vi.fn()} onAttached={vi.fn()} />);

    await waitFor(() => expect(mockListProjects).toHaveBeenCalledTimes(1));
    expect(mockListProjects).toHaveBeenCalledWith(
      expect.objectContaining({ limit: expect.any(Number) }),
    );

    // Recent view is capped at 5 rows.
    const rows = await screen.findAllByTestId("attach-project-row");
    expect(rows).toHaveLength(5);
    expect(screen.getByText("Alpha")).toBeInTheDocument();
    expect(screen.queryByText("Zeta")).not.toBeInTheDocument();
  });

  it("narrows the list to name-matching rows when filtering", async () => {
    mockListProjects.mockResolvedValue([
      row("p1", "Alpha"),
      row("p2", "Beta"),
      row("p3", "Alphabet"),
    ]);

    render(<AttachToProjectModal open onClose={vi.fn()} onAttached={vi.fn()} />);
    const input = await screen.findByTestId("attach-filter");

    fireEvent.change(input, { target: { value: "alph" } });

    const rows = screen.getAllByTestId("attach-project-row");
    expect(rows).toHaveLength(2);
    expect(screen.getByText("Alpha")).toBeInTheDocument();
    expect(screen.getByText("Alphabet")).toBeInTheDocument();
    expect(screen.queryByText("Beta")).not.toBeInTheDocument();
  });

  it("activates, resolves onAttached, then closes — in that order — on row select", async () => {
    const order: string[] = [];
    mockActivate.mockImplementation(async () => {
      order.push("activate");
    });
    const onAttached = vi.fn(async () => {
      order.push("onAttached");
    });
    const onClose = vi.fn(() => {
      order.push("onClose");
    });
    mockListProjects.mockResolvedValue([row("p1", "Alpha")]);

    render(<AttachToProjectModal open onClose={onClose} onAttached={onAttached} />);
    const rowBtn = await screen.findByTestId("attach-project-row");
    fireEvent.click(rowBtn);

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(mockActivate).toHaveBeenCalledWith("p1");
    expect(onAttached).toHaveBeenCalledWith("p1");
    expect(order).toEqual(["activate", "onAttached", "onClose"]);
  });

  it("routes the created project id through onAttached via ProjectCreateModal", async () => {
    const onAttached = vi.fn(async () => {});
    const onClose = vi.fn();
    mockListProjects.mockResolvedValue([row("p1", "Alpha")]);

    render(<AttachToProjectModal open onClose={onClose} onAttached={onAttached} />);
    await waitFor(() => expect(mockListProjects).toHaveBeenCalled());

    fireEvent.click(screen.getByTestId("attach-new-project"));
    fireEvent.click(await screen.findByTestId("stub-create"));

    await waitFor(() => expect(onAttached).toHaveBeenCalledWith("new-proj-id"));
    expect(mockActivate).toHaveBeenCalledWith("new-proj-id");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders a create affordance and no rows when the project list is empty", async () => {
    mockListProjects.mockResolvedValue([]);

    render(<AttachToProjectModal open onClose={vi.fn()} onAttached={vi.fn()} />);
    await waitFor(() => expect(mockListProjects).toHaveBeenCalled());

    expect(await screen.findByTestId("attach-empty")).toHaveTextContent(
      "No projects yet — create one",
    );
    expect(screen.queryAllByTestId("attach-project-row")).toHaveLength(0);
    expect(screen.getByTestId("attach-new-project")).toBeInTheDocument();
  });
});

describe("AttachToProjectModal replace warning — EBATT-616", () => {
  const LAYOUT = [{ rackId: "rack-1", x: 1, y: 0.5, z: 0 }];
  const Q = "Alpha already has a saved layout — replace it with the design on screen?";
  const projectBody = (cabinetPlacements: unknown[]) => ({ success: true, result: { project: { cabinetPlacements } } });
  const stubGet = (body: unknown, status = 200) => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };
  const props = (over: Partial<React.ComponentProps<typeof AttachToProjectModal>> = {}) => ({
    open: true,
    onClose: vi.fn(),
    onAttached: vi.fn(async () => {}),
    confirmReplace: true,
    ...over,
  });
  async function clickRow(): Promise<HTMLElement> {
    const rowBtn = await screen.findByTestId("attach-project-row");
    await act(async () => {
      fireEvent.click(rowBtn);
    });
    return rowBtn;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("M1: asks, focuses Cancel and announces when the picked project holds a layout", async () => {
    mockListProjects.mockResolvedValue([row("p1", "Alpha")]);
    const fetchMock = stubGet(projectBody(LAYOUT));
    render(<AttachToProjectModal {...props()} />);
    await clickRow();

    expect(await screen.findByTestId("attach-replace-confirm")).toHaveTextContent(Q);
    expect(screen.getByTestId("attach-replace-cancel")).toHaveFocus();
    const live = screen.getByTestId("attach-replace-live");
    expect(live).toHaveAttribute("aria-live", "polite");
    expect(live).toHaveTextContent(Q);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/projects/p1",
      expect.objectContaining({ credentials: "include" }),
    );
    expect(mockActivate).not.toHaveBeenCalled();
  });

  it("M2: Replace runs pick() once with no second check", async () => {
    mockListProjects.mockResolvedValue([row("p1", "Alpha")]);
    const fetchMock = stubGet(projectBody(LAYOUT));
    const p = props();
    render(<AttachToProjectModal {...p} />);
    await clickRow();
    fireEvent.click(await screen.findByTestId("attach-replace-ok"));

    await waitFor(() => expect(p.onClose).toHaveBeenCalledTimes(1));
    expect(mockActivate).toHaveBeenCalledTimes(1);
    expect(mockActivate).toHaveBeenCalledWith("p1");
    expect(p.onAttached).toHaveBeenCalledTimes(1);
    expect(p.onAttached).toHaveBeenCalledWith("p1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["click", "Escape"])("M3: Cancel by %s returns to the row and sends nothing", async (how) => {
    mockListProjects.mockResolvedValue([row("p1", "Alpha")]);
    stubGet(projectBody(LAYOUT));
    const p = props();
    render(<AttachToProjectModal {...p} />);
    const rowBtn = await clickRow();
    const cancel = await screen.findByTestId("attach-replace-cancel");
    if (how === "click") fireEvent.click(cancel);
    else fireEvent.keyDown(cancel, { key: "Escape" });

    expect(screen.queryByTestId("attach-replace-confirm")).not.toBeInTheDocument();
    expect(rowBtn).toHaveFocus();
    expect(p.onClose).not.toHaveBeenCalled();
    expect(p.onAttached).not.toHaveBeenCalled();
    expect(mockActivate).not.toHaveBeenCalled();
    expect(screen.getByTestId("attach-project-list")).toBeInTheDocument();
  });

  it.each([
    ["an empty project", projectBody([]), 200],
    ["a failed check", {}, 404],
  ] as const)("M4: %s proceeds without asking", async (_label, body, status) => {
    mockListProjects.mockResolvedValue([row("p1", "Alpha")]);
    stubGet(body, status);
    const p = props();
    render(<AttachToProjectModal {...p} />);
    await clickRow();

    await waitFor(() => expect(p.onAttached).toHaveBeenCalledWith("p1"));
    expect(screen.queryByTestId("attach-replace-confirm")).not.toBeInTheDocument();
  });

  it("M5: a new project never asks", async () => {
    mockListProjects.mockResolvedValue([row("p1", "Alpha")]);
    const fetchMock = stubGet(projectBody(LAYOUT));
    const p = props();
    render(<AttachToProjectModal {...p} />);
    await screen.findByTestId("attach-project-row"); // the list view's New project, not the empty state's
    fireEvent.click(screen.getByTestId("attach-new-project"));
    fireEvent.click(await screen.findByTestId("stub-create"));

    await waitFor(() => expect(p.onAttached).toHaveBeenCalledWith("new-proj-id"));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("M6: without confirmReplace a row click picks with no check", async () => {
    mockListProjects.mockResolvedValue([row("p1", "Alpha")]);
    const fetchMock = stubGet(projectBody(LAYOUT));
    render(<AttachToProjectModal {...props({ confirmReplace: undefined })} />);
    await clickRow();

    await waitFor(() => expect(mockActivate).toHaveBeenCalledWith("p1"));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["close", "new project"])("M7: a late answer after %s never picks", async (how) => {
    mockListProjects.mockResolvedValue([row("p1", "Alpha")]);
    let resolve!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => { resolve = r; })));
    const p = props();
    const { rerender } = render(<AttachToProjectModal {...p} />);
    await clickRow();
    if (how === "close") rerender(<AttachToProjectModal {...p} open={false} />);
    else fireEvent.click(screen.getByTestId("attach-new-project"));

    await act(async () => {
      resolve(new Response(JSON.stringify(projectBody([])), { status: 200 }));
    });
    expect(mockActivate).not.toHaveBeenCalled();
    expect(p.onAttached).not.toHaveBeenCalled();
  });
});

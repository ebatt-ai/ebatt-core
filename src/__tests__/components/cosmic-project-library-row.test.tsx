// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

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

import CosmicProjectLibraryRow from "@/components/project-library/CosmicProjectLibraryRow";
import type { ProjectContextSummary } from "@/lib/project-context/types";

const baseRow: ProjectContextSummary = {
  id: "prj_cosmic_1",
  name: "Cosmic Project",
  projectCode: "CSM-001",
  application: "telecom",
  projectType: "battery",
  stage: 4,
  updatedAt: "2026-05-10T00:00:00.000Z",
  archivedAt: null,
};

const noop = (): void => {};
const noopWith = (_: string): void => {};

function renderRow(
  overrides: Partial<ProjectContextSummary> = {},
  props: {
    isActive?: boolean;
    renaming?: boolean;
    onStartRename?: () => void;
    onSubmitRename?: (_: string) => void;
    onCancelRename?: () => void;
    onArchive?: () => void;
    onRestore?: () => void;
  } = {},
) {
  return render(
    <ul>
      <CosmicProjectLibraryRow
        row={{ ...baseRow, ...overrides }}
        isActive={props.isActive ?? false}
        renaming={props.renaming ?? false}
        onStartRename={props.onStartRename ?? noop}
        onSubmitRename={props.onSubmitRename ?? noopWith}
        onCancelRename={props.onCancelRename ?? noop}
        onArchive={props.onArchive ?? noop}
        onRestore={props.onRestore ?? noop}
      />
    </ul>,
  );
}

afterEach(() => {
  cleanup();
});

describe("CosmicProjectLibraryRow", () => {
  it("renders with 7-column grid class at desktop (md: breakpoint)", () => {
    renderRow();
    const row = screen.getByTestId("project-library-row");
    expect(row.className).toContain(
      "md:grid-cols-[90px_1fr_180px_140px_80px_110px_160px]",
    );
  });

  it("renders with flex-col base class for mobile layout", () => {
    renderRow();
    const row = screen.getByTestId("project-library-row");
    expect(row.className).toContain("flex");
    expect(row.className).toContain("flex-col");
  });

  it("active row: aria-current='page', active classes present, testid preserved", () => {
    renderRow({}, { isActive: true });
    const row = screen.getByTestId("project-library-row");
    expect(row).toHaveAttribute("aria-current", "page");
    expect(row.className).toContain("border-l-4");
    expect(row.className).toContain("border-rim");
  });

  it("inactive row: no aria-current, no active border classes", () => {
    renderRow({}, { isActive: false });
    const row = screen.getByTestId("project-library-row");
    expect(row).not.toHaveAttribute("aria-current");
    expect(row.className).not.toContain("border-l-4");
  });

  it("preserves data-testid='project-library-row' on active row (spec §2.2 MUST)", () => {
    renderRow({}, { isActive: true });
    expect(screen.getByTestId("project-library-row")).toBeInTheDocument();
  });

  it("renders project-row-code testid when projectCode is set", () => {
    renderRow({ projectCode: "CSM-001" });
    expect(screen.getByTestId("project-row-code")).toBeInTheDocument();
    expect(screen.getByText("CSM-001")).toBeInTheDocument();
  });

  it("omits project-row-code testid when projectCode is null", () => {
    renderRow({ projectCode: null });
    expect(screen.queryByTestId("project-row-code")).toBeNull();
  });

  it("renders StageMeter inside a 100-px wrapper with correct aria-label", () => {
    renderRow({ stage: 5 });
    const meter = screen.getByRole("progressbar");
    expect(meter).toHaveAttribute("aria-label", "5 of 10");
    expect(meter).toHaveAttribute("aria-valuenow", "5");
    const wrapper = meter.closest("div.w-\\[100px\\]");
    expect(wrapper).not.toBeNull();
  });

  it("shows renaming input and Save/Cancel buttons when renaming=true", () => {
    const onSubmit = vi.fn();
    renderRow({}, { renaming: true, onSubmitRename: onSubmit });
    const input = screen.getByRole("textbox");
    expect(input).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Save/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Cancel/i })).toBeInTheDocument();
  });

  it("onSubmitRename is called with trimmed text when Save clicked", () => {
    const onSubmit = vi.fn();
    renderRow({ name: "Old Name" }, { renaming: true, onSubmitRename: onSubmit });
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "  New Name  " } });
    fireEvent.click(screen.getByRole("button", { name: /Save/i }));
    expect(onSubmit).toHaveBeenCalledWith("New Name");
  });

  it("Enter key submits the rename", () => {
    const onSubmit = vi.fn();
    renderRow({ name: "Old" }, { renaming: true, onSubmitRename: onSubmit });
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "New" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("New");
  });

  it("Escape key triggers onCancelRename", () => {
    const onCancel = vi.fn();
    renderRow({}, { renaming: true, onCancelRename: onCancel });
    const input = screen.getByRole("textbox");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("onStartRename fires when Rename button clicked", () => {
    const onStartRename = vi.fn();
    renderRow({}, { onStartRename });
    fireEvent.click(screen.getByRole("button", { name: /Rename/i }));
    expect(onStartRename).toHaveBeenCalledOnce();
  });

  it("onArchive fires when Archive button clicked", () => {
    const onArchive = vi.fn();
    renderRow({}, { onArchive });
    fireEvent.click(screen.getByRole("button", { name: /Archive/i }));
    expect(onArchive).toHaveBeenCalledOnce();
  });

  it("onRestore fires when Restore button clicked on archived row", () => {
    const onRestore = vi.fn();
    renderRow(
      { archivedAt: "2026-05-01T00:00:00.000Z" },
      { onRestore },
    );
    fireEvent.click(screen.getByRole("button", { name: /Restore/i }));
    expect(onRestore).toHaveBeenCalledOnce();
  });

  it("archived row shows only Restore, not Open/Rename/Archive", () => {
    renderRow({ archivedAt: "2026-05-01T00:00:00.000Z" });
    expect(screen.getByRole("button", { name: /Restore/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Archive/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Rename/i })).toBeNull();
  });

  it("project name renders as a link to /projects/[id]", () => {
    renderRow();
    const link = screen.getByRole("link", { name: "Cosmic Project" });
    expect(link).toHaveAttribute("href", "/projects/prj_cosmic_1");
  });

  it("renders the Draft badge when isDraft is true (SPEC §5 Sprint 1 test 4)", () => {
    renderRow({ isDraft: true });
    const badge = screen.getByTestId("draft-badge");
    expect(badge).toHaveTextContent("Draft");
    // The badge sits in Column 1 alongside the code, not as an 8th grid item.
    expect(screen.getByTestId("project-row-code").parentElement).toBe(badge.parentElement);
  });

  it("omits the Draft badge for a default project that holds content (regression pin)", () => {
    renderRow({ isDefault: true, isDraft: false });
    expect(screen.queryByTestId("draft-badge")).toBeNull();
  });

  it("omits the Draft badge when isDraft is absent or false", () => {
    renderRow();
    expect(screen.queryByTestId("draft-badge")).toBeNull();
    cleanup();
    renderRow({ isDraft: false });
    expect(screen.queryByTestId("draft-badge")).toBeNull();
  });
});

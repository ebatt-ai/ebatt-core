// @vitest-environment jsdom
/**
 * BUG-FIX-92 regression: ProjectLibraryRow action buttons must carry
 * text-slate-700. Without it, the slate-bordered Open/Rename/Archive/
 * Restore/Cancel buttons inherit the page-default white text colour and
 * become invisible against their white background. The Save button
 * (cyan-filled, renaming state) intentionally keeps text-white.
 *
 * The fix shipped in BUG-FIX-62 (commit 127c2374) added text-slate-700
 * to all five buttons. This test guards against future regressions and
 * pairs with the deploy-time chunk-content check that confirms the
 * class survives the webpack bundling step.
 */

import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import ProjectLibraryRow from "@/components/project-library/LegacyProjectLibraryRow";
import type { ProjectContextSummary } from "@/lib/project-context/types";

const baseRow: ProjectContextSummary = {
  id: "prj_test_1",
  name: "Test Project",
  projectCode: "PRJ-ABCDEF",
  application: "telecom",
  projectType: "battery",
  stage: 1,
  updatedAt: "2026-05-03T00:00:00.000Z",
  archivedAt: null,
};

const noop = (): void => {};
const noopWith = (_: string): void => {};

afterEach(() => {
  cleanup();
});

describe("ProjectLibraryRow — BUG-FIX-92 button visibility", () => {
  it("active+unarchived row: Open/Rename/Archive carry text-slate-700 and not text-white", () => {
    render(
      <ProjectLibraryRow
        row={baseRow}
        renaming={false}
        onStartRename={noop}
        onSubmitRename={noopWith}
        onCancelRename={noop}
        onArchive={noop}
        onRestore={noop}
      />,
    );

    const openLink = screen.getByRole("link", { name: "Open" });
    const renameButton = screen.getByRole("button", { name: "Rename" });
    const archiveButton = screen.getByRole("button", { name: "Archive" });

    for (const el of [openLink, renameButton, archiveButton]) {
      expect(el.className).toContain("text-slate-700");
      expect(el.className).not.toContain("text-white");
    }
  });

  it("archived row: Restore button carries text-slate-700 and not text-white", () => {
    const archivedRow: ProjectContextSummary = {
      ...baseRow,
      id: "prj_test_2",
      archivedAt: "2026-05-01T00:00:00.000Z",
    };

    render(
      <ProjectLibraryRow
        row={archivedRow}
        renaming={false}
        onStartRename={noop}
        onSubmitRename={noopWith}
        onCancelRename={noop}
        onArchive={noop}
        onRestore={noop}
      />,
    );

    const restoreButton = screen.getByRole("button", { name: "Restore" });
    expect(restoreButton.className).toContain("text-slate-700");
    expect(restoreButton.className).not.toContain("text-white");
  });

  it("renaming row: Cancel carries text-slate-700; Save (cyan filled) intentionally retains text-white", () => {
    render(
      <ProjectLibraryRow
        row={baseRow}
        renaming={true}
        onStartRename={noop}
        onSubmitRename={noopWith}
        onCancelRename={noop}
        onArchive={noop}
        onRestore={noop}
      />,
    );

    const cancelButton = screen.getByRole("button", { name: "Cancel" });
    expect(cancelButton.className).toContain("text-slate-700");
    expect(cancelButton.className).not.toContain("text-white");

    const saveButton = screen.getByRole("button", { name: "Save" });
    expect(saveButton.className).toContain("text-white");
  });

  it("renders the project_code chip when row.projectCode is set", () => {
    render(
      <ProjectLibraryRow
        row={{ ...baseRow, projectCode: "PRJ-ABCDEF" }}
        renaming={false}
        onStartRename={noop}
        onSubmitRename={noopWith}
        onCancelRename={noop}
        onArchive={noop}
        onRestore={noop}
      />,
    );

    expect(screen.getByText("PRJ-ABCDEF")).toBeInTheDocument();
    expect(screen.getByTestId("project-row-code")).toBeInTheDocument();
  });

  it("omits the project_code chip when row.projectCode is null", () => {
    render(
      <ProjectLibraryRow
        row={{ ...baseRow, projectCode: null }}
        renaming={false}
        onStartRename={noop}
        onSubmitRename={noopWith}
        onCancelRename={noop}
        onArchive={noop}
        onRestore={noop}
      />,
    );

    expect(screen.queryByTestId("project-row-code")).toBeNull();
  });

  it("renders the Draft badge when isDraft is true (SPEC §5 Sprint 2 test 3)", () => {
    render(
      <ProjectLibraryRow
        row={{ ...baseRow, projectCode: null, isDraft: true }}
        renaming={false}
        onStartRename={noop}
        onSubmitRename={noopWith}
        onCancelRename={noop}
        onArchive={noop}
        onRestore={noop}
      />,
    );

    expect(screen.getByTestId("draft-badge")).toHaveTextContent("Draft");
    // The badge renders even when there is no project code.
    expect(screen.queryByTestId("project-row-code")).toBeNull();
  });

  it("does not render the Draft badge for a filled default project (isDefault, no isDraft)", () => {
    render(
      <ProjectLibraryRow
        row={{ ...baseRow, isDefault: true, isDraft: false }}
        renaming={false}
        onStartRename={noop}
        onSubmitRename={noopWith}
        onCancelRename={noop}
        onArchive={noop}
        onRestore={noop}
      />,
    );
    expect(screen.queryByTestId("draft-badge")).toBeNull();
  });

  it("omits the Draft badge when isDraft is absent or false (test 3)", () => {
    render(
      <ProjectLibraryRow
        row={baseRow}
        renaming={false}
        onStartRename={noop}
        onSubmitRename={noopWith}
        onCancelRename={noop}
        onArchive={noop}
        onRestore={noop}
      />,
    );
    expect(screen.queryByTestId("draft-badge")).toBeNull();
    cleanup();
    render(
      <ProjectLibraryRow
        row={{ ...baseRow, isDraft: false }}
        renaming={false}
        onStartRename={noop}
        onSubmitRename={noopWith}
        onCancelRename={noop}
        onArchive={noop}
        onRestore={noop}
      />,
    );
    expect(screen.queryByTestId("draft-badge")).toBeNull();
  });
});

// @vitest-environment jsdom
/**
 * Unit tests for DocumentRow (EBATT-219 Sprint 2, FR-housekeep-2).
 *
 * DocumentRow is the per-row sub-component extracted verbatim from
 * DocumentsCard.tsx. These cases pin the lifted DOM so the extraction stays
 * behaviour-neutral:
 *   T1 non-sealed row renders rev letter, doc-type label · docNumber, title,
 *      and a DocStatusBadge — with NO "Sealed externally" pill.
 *   T2 sealed row (latestVersionSealedExternally === 1) renders the sealed pill.
 *   T3 clicking the row button calls onOpen with the row id.
 *   T4 the Regenerate sub-block renders only when showRegenerate is true and
 *      calls onRegenerate on click.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { DocumentRow } from "@/components/projects/DocumentsCardRow";
import type { DocumentsCardRow } from "@/lib/doc-register/queries";

function makeRow(overrides: Partial<DocumentsCardRow> = {}): DocumentsCardRow {
  return {
    id: "doc-1",
    docNumber: "PRJ-ABC123-IEEE485-001",
    title: "IEEE 485 Sizing Calc",
    docType: "IEEE485",
    originator: "USER",
    currentRev: 1,
    revisionLetter: "A",
    currentStatus: "S3",
    updatedAt: 1_700_000_000,
    latestVersionSha256: "a".repeat(64),
    latestVersionSealedExternally: 0,
    ...overrides,
  };
}

const noop = (): void => {};

function renderRow(props: Partial<React.ComponentProps<typeof DocumentRow>> = {}) {
  const doc = props.doc ?? makeRow();
  return render(
    <DocumentRow
      doc={doc}
      isExpanded={false}
      onOpen={noop}
      registerRef={noop}
      showRegenerate={false}
      isPending={false}
      daysRemaining={0}
      onRegenerate={noop}
      {...props}
    />,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("DocumentRow (EBATT-219 Sprint 2)", () => {
  // T1
  it("renders rev letter, type · number, title and status badge for a non-sealed row", () => {
    renderRow({ doc: makeRow({ currentStatus: "S1" }) });
    const rowBtn = screen.getByRole("row");
    expect(rowBtn).toHaveTextContent("IEEE 485 Sizing Calc");
    expect(rowBtn).toHaveTextContent("PRJ-ABC123-IEEE485-001");
    expect(rowBtn).toHaveTextContent(/Rev A/);
    // DocStatusBadge emits the status text.
    expect(within(rowBtn).getByText(/S1\s+Issued for Review/)).toBeInTheDocument();
    // No sealed pill on a non-sealed row.
    expect(screen.queryByLabelText("Sealed externally")).not.toBeInTheDocument();
  });

  // T2
  it("renders the sealed pill when latestVersionSealedExternally === 1", () => {
    renderRow({ doc: makeRow({ latestVersionSealedExternally: 1 }) });
    expect(screen.getByLabelText("Sealed externally")).toBeInTheDocument();
  });

  // T3
  it("calls onOpen with the row id when the row button is clicked", () => {
    const onOpen = vi.fn();
    renderRow({ doc: makeRow({ id: "doc-click" }), onOpen });
    fireEvent.click(screen.getByRole("row"));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith("doc-click");
  });

  // T4
  it("renders the Regenerate sub-block only when showRegenerate and fires onRegenerate", () => {
    const onRegenerate = vi.fn();
    const { rerender } = render(
      <DocumentRow
        doc={makeRow({ docNumber: "PRJ-RG-IEEE485-009" })}
        isExpanded={false}
        onOpen={noop}
        registerRef={noop}
        showRegenerate={false}
        isPending={false}
        daysRemaining={5}
        onRegenerate={onRegenerate}
      />,
    );
    // Absent when showRegenerate is false.
    expect(screen.queryByRole("button", { name: /Regenerate/i })).not.toBeInTheDocument();

    rerender(
      <DocumentRow
        doc={makeRow({ docNumber: "PRJ-RG-IEEE485-009" })}
        isExpanded={false}
        onOpen={noop}
        registerRef={noop}
        showRegenerate={true}
        isPending={false}
        daysRemaining={5}
        onRegenerate={onRegenerate}
      />,
    );
    const regenBtn = screen.getByRole("button", {
      name: /Regenerate PRJ-RG-IEEE485-009 — free, 5 days left/i,
    });
    expect(regenBtn).toBeInTheDocument();
    fireEvent.click(regenBtn);
    expect(onRegenerate).toHaveBeenCalledTimes(1);
  });
});

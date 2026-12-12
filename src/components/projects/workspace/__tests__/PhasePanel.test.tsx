// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import PhasePanel from "../PhasePanel";
import type { PhaseRollup } from "@/lib/project-workspace/aggregate";
import type { DocumentsCardRow } from "@/lib/doc-register/queries";

/**
 * Minimal `DocumentsCardRow` fixture — only the fields PhasePanel reads
 * (`id`, `title`, `docType`, `revisionLetter`) carry test intent; the rest are
 * inert literals satisfying the interface. No time, no random.
 */
function docRow(overrides: Partial<DocumentsCardRow>): DocumentsCardRow {
  return {
    id: "doc-1",
    docNumber: "EB-0001",
    title: "Untitled",
    docType: "IEEE485",
    originator: "USER",
    currentRev: 0,
    revisionLetter: "A",
    currentStatus: "S0",
    updatedAt: 0,
    latestVersionSha256: "",
    latestVersionSealedExternally: 0,
    ...overrides,
  };
}

const E2_ROLLUP: PhaseRollup = {
  phase: "E2",
  status: "in-progress",
  completeCount: 1,
  totalCount: 2,
};

const E4_ROLLUP: PhaseRollup = {
  phase: "E4",
  status: "not-started",
  completeCount: 0,
  totalCount: 1,
};

afterEach(cleanup);

describe("PhasePanel", () => {
  it("renders one artifact row per document with title, human label, and rev", () => {
    const documents: DocumentsCardRow[] = [
      docRow({
        id: "d1",
        title: "Sizing calc",
        docType: "IEEE485",
        revisionLetter: "A",
      }),
      docRow({
        id: "d2",
        title: "Venting calc",
        docType: "H2VENT",
        revisionLetter: "B",
      }),
    ];
    const { container } = render(
      <PhasePanel projectId="p1" phase={E2_ROLLUP} documents={documents} />,
    );
    const rows = container.querySelectorAll("[data-doc-id]");
    expect(rows).toHaveLength(2);
    expect(container.textContent).toContain("Sizing calc");
    expect(container.textContent).toContain("IEEE 485 Battery Sizing");
    expect(container.textContent).toContain("Venting calc");
    expect(container.textContent).toContain("EN 50272-2 Hydrogen Venting");
    expect(
      container.querySelector('[data-doc-id="d2"]')?.textContent,
    ).toContain("Rev B");
  });

  it("renders the empty-slot line AND the primary CTA when there are no documents", () => {
    const { container, getByTestId } = render(
      <PhasePanel projectId="p1" phase={E4_ROLLUP} documents={[]} />,
    );
    expect(container.querySelectorAll("[data-doc-id]")).toHaveLength(0);
    expect(container.querySelector("[data-empty]")).not.toBeNull();
    expect(getByTestId("phase-cta")).toBeInTheDocument();
    // E4 primaryAction.label = "Open Design Studio" (phase-model.ts).
    expect(getByTestId("phase-cta").textContent).toBe("Open Design Studio");
  });

  it("gives the panel root id=phase-{key} to match the stage-rail anchor", () => {
    const { getByTestId } = render(
      <PhasePanel projectId="p1" phase={E4_ROLLUP} documents={[]} />,
    );
    // Must equal PhaseStatusPill's href="#phase-E4" target byte-for-byte.
    expect(getByTestId("phase-panel").getAttribute("id")).toBe("phase-E4");
  });

  it("builds the primary CTA href carrying ?projectId={id}", () => {
    const { getByTestId } = render(
      <PhasePanel projectId="proj-9" phase={E2_ROLLUP} documents={[]} />,
    );
    // E2 primaryAction.href → /tools/ieee-485-battery-sizing?projectId=...
    expect(getByTestId("phase-cta").getAttribute("href")).toBe(
      "/tools/ieee-485-battery-sizing?projectId=proj-9",
    );
  });
});

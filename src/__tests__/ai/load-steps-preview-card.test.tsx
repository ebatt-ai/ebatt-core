// @vitest-environment jsdom
// EBATT-249 Sprint 4 — LoadStepsPreviewSection render tests (plan Phase 3).
// jsdom render-test precedent: atlas-recommendation-card.test.tsx.
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

// Sprint 5 mounts <LoadStepsApplySection> inside ProjectExtractionCard, which
// calls the throwing useProjectContext(). The getToolCard() case (plan #6)
// renders that card without a <ProjectContextProvider>, so mock the hook with a
// null project — the apply section then renders its "open a project" note and
// never PATCHes, leaving the preview rows under test unaffected.
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({ project: null, patchContext: vi.fn() }),
}));

import { LoadStepsPreviewSection } from "@/components/ai/cards/LoadStepsPreviewSection";
import { getToolCard } from "@/components/ai/ToolResultCard";
import type { ParsedLoadStep, ParseLoadResult } from "@/lib/project-documents/load-bridge";
import type { ProjectExtractionOutput } from "@/components/ai/cards/project-document-cards";

function makeStep(label: string, durationMinutes: number, loadKw: number): ParsedLoadStep {
  return { label, durationMinutes, loadKw, source: "extracted" };
}

function makeExtractionOutput(loadSteps: ParseLoadResult): ProjectExtractionOutput {
  return {
    uploadId: "up-1",
    filename: "load-schedule.pdf",
    status: "completed",
    gapCount: 0,
    hasGaps: false,
    params: {},
    loadSteps,
  };
}

describe("LoadStepsPreviewSection", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders header count and one row per step with label, duration, kW (plan #1)", () => {
    render(
      <LoadStepsPreviewSection
        loadSteps={{
          status: "ok",
          steps: [makeStep("0-1min", 1, 16.8), makeStep("1-60min", 59, 7.2)],
          skippedCount: 0,
        }}
      />,
    );
    expect(screen.getByText("Parsed Load Steps (2)")).toBeInTheDocument();
    expect(screen.getByText("0-1min")).toBeInTheDocument();
    expect(screen.getByText("1 min")).toBeInTheDocument();
    expect(screen.getByText("16.80 kW")).toBeInTheDocument();
    expect(screen.getByText("1-60min")).toBeInTheDocument();
    expect(screen.getByText("59 min")).toBeInTheDocument();
    expect(screen.getByText("7.20 kW")).toBeInTheDocument();
    expect(screen.queryByText(/System voltage required/)).not.toBeInTheDocument();
  });

  it("renders the voltage-required note AND the resolvable watt-derived row (plan #2)", () => {
    render(
      <LoadStepsPreviewSection
        loadSteps={{
          status: "needsVoltage",
          steps: [makeStep("Inverter", 60, 4)],
          ampsOnlyCount: 2,
          skippedCount: 0,
        }}
      />,
    );
    expect(
      screen.getByText("System voltage required to convert 2 amp-rated load(s)"),
    ).toBeInTheDocument();
    expect(screen.getByText("Inverter")).toBeInTheDocument();
    expect(screen.getByText("4.00 kW")).toBeInTheDocument();
  });

  it("renders the note-only case when needsVoltage carries no steps (plan known-issue)", () => {
    render(
      <LoadStepsPreviewSection
        loadSteps={{ status: "needsVoltage", steps: [], ampsOnlyCount: 3, skippedCount: 0 }}
      />,
    );
    expect(
      screen.getByText("System voltage required to convert 3 amp-rated load(s)"),
    ).toBeInTheDocument();
    // No broken zero-count header.
    expect(screen.queryByText(/Parsed Load Steps/)).not.toBeInTheDocument();
  });

  it("renders the skipped-entries note when skippedCount > 0 (plan #3)", () => {
    render(
      <LoadStepsPreviewSection
        loadSteps={{ status: "ok", steps: [makeStep("Relays", 30, 0.5)], skippedCount: 1 }}
      />,
    );
    expect(
      screen.getByText("1 entry skipped — no duration or unparseable"),
    ).toBeInTheDocument();
  });

  it("T-981-13: lists each skipped entry with its reason and wraps the full text", () => {
    render(
      <LoadStepsPreviewSection
        loadSteps={{
          status: "ok",
          steps: [makeStep("Standing load", 480, 2.5)],
          skippedCount: 2,
          skipped: [
            { entry: "CT, continuous, 5A", reason: "no_duration" },
            { entry: "UPS, continuous, 5kVA, 60min", reason: "unparseable" },
          ],
        }}
      />,
    );
    expect(screen.getByText("Skipped Entries (2)")).toBeInTheDocument();
    expect(screen.getByText("CT, continuous, 5A")).toBeInTheDocument();
    expect(screen.getByText("no duration")).toBeInTheDocument();
    expect(screen.getByText("UPS, continuous, 5kVA, 60min")).toBeInTheDocument();
    expect(screen.getByText("unrecognised format")).toBeInTheDocument();
    expect(
      screen.queryByText("2 entries skipped — no duration or unparseable"),
    ).not.toBeInTheDocument();
    // Amendment A6: no truncation; the full entry text is readable in the document.
    const entry = screen.getByText("CT, continuous, 5A");
    expect(entry.className).not.toContain("truncate");
    expect(entry.className).toContain("break-words");
  });

  it("T-981-13: keeps the count-only sentence for a payload with no skipped entries", () => {
    render(
      <LoadStepsPreviewSection
        loadSteps={{ status: "ok", steps: [makeStep("Relays", 30, 0.5)], skippedCount: 2 }}
      />,
    );
    expect(
      screen.getByText("2 entries skipped — no duration or unparseable"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Skipped Entries (2)")).not.toBeInTheDocument();
  });

  it("renders nothing when loadSteps is undefined (plan #4)", () => {
    const { container } = render(<LoadStepsPreviewSection loadSteps={undefined} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when status is 'empty' (plan #5)", () => {
    const { container } = render(<LoadStepsPreviewSection loadSteps={{ status: "empty" }} />);
    expect(container.firstChild).toBeNull();
  });

  it("getToolCard interpretProjectDocument card renders the step rows (plan #6)", () => {
    const card = getToolCard(
      "interpretProjectDocument",
      makeExtractionOutput({
        status: "ok",
        steps: [makeStep("0-1min", 1, 16.8)],
        skippedCount: 0,
      }),
    );
    render(<>{card}</>);
    expect(screen.getByText("Parsed Load Steps (1)")).toBeInTheDocument();
    expect(screen.getByText("16.80 kW")).toBeInTheDocument();
  });
});

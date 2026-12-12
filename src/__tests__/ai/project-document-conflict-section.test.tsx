// @vitest-environment jsdom
// EBATT-981 Sprint 1 — ConflictSection source label (plan Phase 2, T-981-6).
// jsdom render-test precedent: load-steps-preview-card.test.tsx.
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { ConflictSection, type ConflictInfo } from "@/components/ai/cards/project-document-fields";

function renderConflicts(conflicts: ConflictInfo[]): void {
  render(
    <ConflictSection
      conflicts={conflicts}
      resolutions={{}}
      onResolve={vi.fn()}
      disabled={false}
    />,
  );
}

describe("ConflictSection source labels (EBATT-981)", () => {
  afterEach(() => {
    cleanup();
  });

  it("T-981-6 labels a blank source as previous extraction, never an empty pair", () => {
    renderConflicts([
      { field: "systemVoltage", sources: [{ value: 125, source: "", uploadId: "" }] },
    ]);

    expect(screen.getByText("125")).toBeInTheDocument();
    expect(screen.getByText("(previous extraction)")).toBeInTheDocument();
    expect(screen.queryByText("()")).not.toBeInTheDocument();
    expect(screen.queryByText("\u2014 ()")).not.toBeInTheDocument();
  });

  it("keeps a real filename as the source label", () => {
    renderConflicts([
      {
        field: "systemVoltage",
        sources: [{ value: 125, source: "loads.pdf", uploadId: "upload-1" }],
      },
    ]);

    expect(screen.getByText("(loads.pdf)")).toBeInTheDocument();
  });
});

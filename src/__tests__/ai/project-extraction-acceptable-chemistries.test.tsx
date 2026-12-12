// @vitest-environment jsdom
/**
 * EBATT-778 Sprint 1 — the extraction card lists the chemistries a document permits, does not mark
 * Preferred Chemistry MISSING when it permits several, and keeps Confirm enabled (cases 10-12).
 * gaps and gapAnalysis come from the real identifyGaps / analyzeGaps, as interpretProjectDocument builds them.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({ project: { id: "p1", name: "ZR" }, activate: vi.fn(), patchContext: vi.fn() }),
}));

import { ChatActionProvider } from "@/components/ai/ChatActionContext";
import { ProjectExtractionCard } from "@/components/ai/cards/project-document-cards";
import { identifyGaps } from "@/lib/project-documents/extraction-schemas";
import { analyzeGaps } from "@/lib/project-documents/gap-analyzer";

const sendMessage = vi.fn().mockResolvedValue(undefined);
const STATED = { systemVoltage: 125, backupDuration: 8, totalContinuousLoad: 40 };
const WITH_LIST = { ...STATED, acceptableChemistries: ["VRLA", "VLA", "NiCd"] };

function renderCard(params: Record<string, unknown>): void {
  const gaps = identifyGaps(params);
  render(
    <ChatActionProvider value={{ sendMessage, isAuthenticated: true }}>
      <ProjectExtractionCard
        data={{
          uploadId: "up-778", filename: "spec.pdf", status: "review", projectType: "general", confidence: 0.9,
          params, gaps, gapCount: gaps.length, hasGaps: gaps.length > 0,
          gapAnalysis: analyzeGaps(params, "general"),
        }}
      />
    </ChatActionProvider>,
  );
}

function rowValue(key: string): string | null | undefined {
  return screen.getByTestId(`extraction-field-${key}`).querySelector(".font-mono")?.textContent;
}

afterEach(() => {
  cleanup();
});

describe("ProjectExtractionCard — acceptable chemistries (EBATT-778)", () => {
  it("should list the acceptable chemistries and not mark Preferred Chemistry missing", () => {
    renderCard(WITH_LIST);
    expect(rowValue("acceptableChemistries")).toBe("VRLA, VLA, NiCd");
    expect(screen.getByTestId("extraction-field-preferredChemistry")).not.toHaveTextContent("MISSING");
  });

  it("should keep Confirm & Save to Project enabled", () => {
    renderCard(WITH_LIST);
    expect(screen.getByRole("button", { name: /Confirm & Save to Project/ })).toBeEnabled();
  });

  it("should mark Preferred Chemistry missing and show an empty list row without the list", () => {
    renderCard(STATED);
    expect(screen.getByTestId("extraction-field-preferredChemistry")).toHaveTextContent("MISSING");
    expect(rowValue("acceptableChemistries")).toBe("—");
  });
});

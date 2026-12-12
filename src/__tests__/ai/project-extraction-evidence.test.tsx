// @vitest-environment jsdom
/**
 * EBATT-925 Sprint 4 (SPEC tests 11–13): the Confirm card renders one evidence
 * line per value — the page and quote when verified, the pinned label otherwise.
 * Mounts the real ToolResultCard (the only production router).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({ project: { id: "p1", name: "ZR" }, activate: vi.fn(), patchContext: vi.fn() }),
}));

import ToolResultCard from "@/components/ai/ToolResultCard";
import { ChatActionProvider } from "@/components/ai/ChatActionContext";
import { EVIDENCE_LABELS } from "@/components/ai/cards/project-document-fields";
import type { FieldEvidence } from "@/lib/project-documents/page-text/quote-locator";

const sendMessage = vi.fn().mockResolvedValue(undefined);

function renderTool(output: unknown): void {
  render(
    <ChatActionProvider value={{ sendMessage, isAuthenticated: true }}>
      <ToolResultCard toolName="interpretProjectDocument" state="output-available" args={{}} output={output} />
    </ChatActionProvider>,
  );
}

function extraction(
  params: Record<string, unknown>,
  evidence?: Record<string, FieldEvidence>,
): Record<string, unknown> {
  return {
    uploadId: "up-925",
    filename: "spec.pdf",
    fileType: "pdf",
    status: "review",
    projectType: "general",
    confidence: 0.9,
    params,
    gaps: [],
    gapCount: 0,
    hasGaps: false,
    ...(evidence ? { evidence } : {}),
  };
}

afterEach(() => {
  cleanup();
  sendMessage.mockClear();
});

describe("EBATT-925 Confirm card evidence line", () => {
  it("renders the page and quote for a verified value", () => {
    renderTool(
      extraction(
        { systemVoltage: 108 },
        {
          systemVoltage: {
            status: "verified",
            page: 3,
            line: 2,
            quote: "Nominal system voltage: 108 VDC",
          },
        },
      ),
    );

    expect(screen.getByTestId("extraction-evidence-systemVoltage").textContent).toBe(
      "p.3 · “Nominal system voltage: 108 VDC”",
    );
  });

  it("renders each pinned label and none when the map is absent", () => {
    renderTool(
      extraction(
        { systemVoltage: 108, backupDuration: 8, ambientTemperature: 25 },
        {
          systemVoltage: { status: "not_found" },
          backupDuration: { status: "scanned" },
          ambientTemperature: { status: "not_checked" },
        },
      ),
    );

    expect(screen.getByTestId("extraction-evidence-systemVoltage").textContent).toBe(
      EVIDENCE_LABELS.not_found,
    );
    expect(screen.getByTestId("extraction-evidence-backupDuration").textContent).toBe(
      EVIDENCE_LABELS.scanned,
    );
    expect(screen.getByTestId("extraction-evidence-ambientTemperature").textContent).toBe(
      EVIDENCE_LABELS.not_checked,
    );

    cleanup();
    renderTool(extraction({ systemVoltage: 108 }));
    expect(screen.queryByTestId("extraction-evidence-systemVoltage")).toBeNull();
  });

  it("renders the not-checked label for a boolean value", () => {
    renderTool(
      extraction(
        { temperatureCompensation: true },
        { temperatureCompensation: { status: "not_checked" } },
      ),
    );

    expect(screen.getByTestId("extraction-evidence-temperatureCompensation").textContent).toBe(
      EVIDENCE_LABELS.not_checked,
    );
  });
});

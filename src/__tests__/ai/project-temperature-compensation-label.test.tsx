// @vitest-environment jsdom
/**
 * EBATT-799 (PRD B): the temperatureCompensation row states that the value is a charger
 * requirement and not a sizing input, on both cards that render PREFERENCE_FIELDS, and Confirm
 * still reports it "Not saved". RA-799 mounts the real ToolResultCard (the only production router).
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
import { PREFERENCE_FIELDS } from "@/components/ai/cards/project-document-fields";
import { buildRequirementsFromExtraction } from "@/lib/project-documents/extraction-to-requirements";

const LABEL = "Charger temperature compensation required (not used in sizing)";
const sendMessage = vi.fn().mockResolvedValue(undefined);

const rowLabel = (target: HTMLElement): string => target.querySelector("span")?.textContent ?? "";
const rowValue = (target: HTMLElement): string => target.querySelector(".font-mono")?.textContent ?? "";
const row = (): HTMLElement => screen.getByTestId("extraction-field-temperatureCompensation");

function renderTool(toolName: string, output: unknown): void {
  render(
    <ChatActionProvider value={{ sendMessage, isAuthenticated: true }}>
      <ToolResultCard toolName={toolName} state="output-available" args={{}} output={output} />
    </ChatActionProvider>,
  );
}

const EXTRACTION = {
  uploadId: "up-799", filename: "spec.pdf", status: "review", projectType: "general", confidence: 0.9,
  params: { temperatureCompensation: true }, gaps: [], gapCount: 0, hasGaps: false,
};

const template = (value: boolean) => ({
  templateType: "substation", templateName: "Substation", description: "Substation battery",
  recommendedFor: "Substations", defaults: { temperatureCompensation: value },
  editableFields: [], detectedFromDescription: false, allTemplates: [],
});

afterEach(() => {
  cleanup();
  sendMessage.mockClear();
});

describe("EBATT-799 temperatureCompensation label", () => {
  it("should show the exact charger-requirement label and Yes on the extraction card", () => {
    renderTool("interpretProjectDocument", EXTRACTION);
    expect(rowLabel(row())).toBe(LABEL);
    expect(rowValue(row())).toBe("Yes");
    expect(row().textContent).not.toContain("Temp. Compensation");
  });

  it("should show the exact label and Yes on the template card", () => {
    renderTool("suggestProjectTemplate", template(true));
    expect(rowLabel(row())).toBe(LABEL);
    expect(rowValue(row())).toBe("Yes");
  });

  it("should keep the No value visible on the template card when compensation is not required", () => {
    renderTool("suggestProjectTemplate", template(false));
    expect(rowLabel(row())).toBe(LABEL);
    expect(rowValue(row())).toBe("No");
  });

  it("should still report the key as not saved by the Confirm mapping", () => {
    const mapped = buildRequirementsFromExtraction({
      params: { systemVoltage: 108, temperatureCompensation: true }, uploadId: "up-799",
    });
    expect(mapped.unmapped).toContainEqual({ key: "temperatureCompensation", value: "true" });
    const values = mapped.body?.values ?? {};
    expect(Object.keys(values)).not.toContain("temperatureCompensation");
  });

  it("should define exactly one temperatureCompensation entry with the new label", () => {
    expect(PREFERENCE_FIELDS.filter((f) => f.key === "temperatureCompensation").map((f) => f.label))
      .toEqual([LABEL]);
  });
});

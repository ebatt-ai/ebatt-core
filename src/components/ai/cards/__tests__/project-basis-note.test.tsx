// @vitest-environment jsdom
/**
 * EBATT-553 Sprint 2 (#1239) — a project-chat tool that ran on a model value instead of the
 * project's held value carries `projectBasisNote`; the user must see it under the tool's card.
 *
 * Renders the REAL `ToolResultCard` (the single mount, D-553-3) — not a stub — and builds the
 * note with the REAL `overrideNote`, so this suite cannot drift from the wrapper's wording.
 *  T8  calculateIEEE485 + note: the IEEE 485 card renders AND the note sits with it.
 *  T9  the same output without a note: no note.
 *  T10 a tool with no dedicated card (GenericCard fallback) + note: the note still shows.
 *  T11 non-object / error / empty / non-string notes: no note, no throw.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import ToolResultCard from "@/components/ai/ToolResultCard";
import { overrideNote } from "@/lib/ai/tools/project-held-inputs";

afterEach(cleanup);

const NOTE = overrideNote([{ key: "temperature", project: 15, used: 25 }]);
const BASIS = { fromProject: [], overridden: [{ key: "temperature", project: 15, used: 25 }], floors: [] };
const IEEE485_OUTPUT = { requiredCapacityAh: 289, temperatureFactor: 1, projectBasis: BASIS };

function renderCard(toolName: string, output: unknown): void {
  render(<ToolResultCard toolName={toolName} state="output-available" args={{}} output={output} />);
}

describe("EBATT-553 ProjectBasisNote under ToolResultCard", () => {
  it("should build the note the wrapper writes (guards T9/T11 against a null NOTE)", () => {
    expect(NOTE).toBe("Used sizing temperature 25 °C instead of the project's 15 °C.");
  });

  it("T8: should show the note under the IEEE 485 card when the output carries projectBasisNote", () => {
    renderCard("calculateIEEE485", { ...IEEE485_OUTPUT, projectBasisNote: NOTE });
    expect(screen.getByTestId("ieee485-accuracy-notice-calc-card")).toBeInTheDocument();
    const note = screen.getByTestId("project-basis-note");
    expect(note).toHaveTextContent(NOTE as string);
    expect(note).toHaveTextContent("Not the project's saved value");
  });

  it("T9: should show no note when the output has no projectBasisNote", () => {
    renderCard("calculateIEEE485", IEEE485_OUTPUT);
    expect(screen.getByTestId("ieee485-accuracy-notice-calc-card")).toBeInTheDocument();
    expect(screen.queryByTestId("project-basis-note")).toBeNull();
  });

  it("T10: should show the note for a tool rendered by the GenericCard fallback", () => {
    renderCard("runVentilationDesign", { airflowM3h: 120, projectBasis: BASIS, projectBasisNote: NOTE });
    expect(screen.getByTestId("project-basis-note")).toHaveTextContent(NOTE as string);
  });

  it.each([
    ["a plain-text output", "plain text"],
    ["an error output", { error: "x" }],
    ["an empty-string note", { projectBasisNote: "" }],
    ["a non-string note", { projectBasisNote: 42 }],
  ])("T11: should show no note and not throw for %s", (_label, output) => {
    expect(() => renderCard("calculateIEEE485", output)).not.toThrow();
    expect(screen.queryByTestId("project-basis-note")).toBeNull();
  });
});

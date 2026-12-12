// @vitest-environment jsdom
/**
 * EBATT-BUGFIX-2475 (#2475) — a project-chat tool that declined to compute because the project
 * does not hold a required input must draw a request for input, not a red "failed" card.
 *
 * The output is built ONCE from the REAL wrapper (`withProjectHeldInputs`) over the REAL
 * `calculateIEEE485` tool with a project record that has no battery chemistry — no hand-written
 * result fixture — and passed unchanged to the REAL `ToolResultCard`. No model call is made.
 *  RA-2475a: the missing-input refusal draws "More information needed" and names battery chemistry;
 *            no "failed"/"ERROR"/"Ask the user for these only"/"batteryType".
 *  RA-2475b: a plain `{ error: "boom" }` still draws the red "calculateIEEE485 failed" card.
 *  RA-2475c: the object the model receives still tells it to ask for only the missing inputs.
 */
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({ calculateIEEE485BatterySize: vi.fn(() => null) }));
vi.mock("ai", () => ({ tool: (t: unknown) => t }));

import ToolResultCard from "@/components/ai/ToolResultCard";
import { createCalculationTools } from "@/lib/ai/tools/calculation-tools";
import { withProjectHeldInputs } from "@/lib/ai/tools/project-held-inputs";
import { isNeedsInput } from "@/lib/ai/tools/held-input-model-facing";
import { getActionsForTool } from "@/components/ai/cards/tool-action-footer";
import type { ProjectRecord } from "@/lib/ai/project-record";
import type { DocumentedDutyCycle } from "@/lib/project-documents/documented-loads";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

const ENV = { ANTHROPIC_API_KEY: "k", DB: {} } as unknown as AIEnv;
const OPTS = { toolCallId: "t1", messages: [] };

/** The reported case: the project holds the voltage and backup time, but no battery chemistry. */
const RECORD_NO_CHEMISTRY: ProjectRecord = {
  projectId: "p-2475", sources: {}, ieee485: null, h2Vent: null, selectedBattery: null, room: null, altitudeM: null,
  values: { systemVoltageV: 108, backupTimeMinutes: 480, sizingTemperatureC: 15 },
};

let out: Record<string, unknown>;
let gapOut: Record<string, unknown>;

/** EBATT-980: a 480-minute profile that does not carry the document's minute-0 trip. */
const GAP_STEPS = [
  { durationMinutes: 1, loadKw: 2.5002, label: "0-1min" },
  { durationMinutes: 478, loadKw: 2.5002, label: "1-479min" },
  { durationMinutes: 1, loadKw: 13.3002, label: "479-480min" },
];
const DOCUMENTED_WITH_TRIP: DocumentedDutyCycle = {
  voltageV: 108, continuousLoadKw: 2.5002, periods: [],
  momentary: [{ label: "CB tripping", loadKw: 5.4, startMinute: 0, durationMinutes: 1 }],
};
const RECORD_GAP: ProjectRecord = {
  ...RECORD_NO_CHEMISTRY,
  documentedLoads: DOCUMENTED_WITH_TRIP,
  values: {
    systemVoltageV: 108, chemistryPreference: "VRLA", backupTimeMinutes: 480, sizingTemperatureC: 15,
    loadProfile: { presetId: null, steps: GAP_STEPS },
  },
};

beforeAll(async () => {
  const real = createCalculationTools(ENV, testActor()).calculateIEEE485;
  const wrapped = withProjectHeldInputs({ calculateIEEE485: real }, async () => RECORD_NO_CHEMISTRY)
    .calculateIEEE485 as unknown as { execute: (input: unknown, options: unknown) => Promise<Record<string, unknown>> };
  out = await wrapped.execute({ totalLoadWatts: 2500, autonomyMinutes: 480 }, OPTS);
  const gapWrapped = withProjectHeldInputs({ calculateIEEE485: real }, async () => RECORD_GAP)
    .calculateIEEE485 as unknown as { execute: (input: unknown, options: unknown) => Promise<Record<string, unknown>> };
  gapOut = await gapWrapped.execute({}, OPTS);
});

afterEach(cleanup);

function renderOutput(output: unknown): HTMLElement {
  const { container } = render(
    <ToolResultCard toolName="calculateIEEE485" state="output-available" args={{}} output={output} />,
  );
  return container;
}

describe("EBATT-BUGFIX-2475 needs-input card (real wrapper output)", () => {
  it("RA-2475a: should show a request for information, not a failed card", () => {
    const container = renderOutput(out);
    expect(screen.getByText("More information needed")).toBeInTheDocument();
    expect(screen.getByText("Battery chemistry is not set on this project.")).toBeInTheDocument();
    expect(container.textContent).not.toContain("failed");
    expect(container.textContent).not.toContain("ERROR");
    expect(container.textContent).not.toContain("Ask the user for these only");
    expect(container.textContent).not.toContain("batteryType");
    expect(screen.queryByTestId("error-card-shell")).toBeNull();
    expect(screen.getByTestId("needs-input-card-shell")).toBeInTheDocument();
    expect(out.detail).toBeUndefined();
  });

  it("RA-980: should render the documented-load refusal with the guard's detail", () => {
    const container = renderOutput(gapOut);
    expect(screen.getByText("More information needed")).toBeInTheDocument();
    expect(screen.getByText("A load the document states is not set on this project.")).toBeInTheDocument();
    expect(container.textContent).toContain("CB tripping");
    expect(container.textContent).toContain("50.0 A missing");
    expect(container.textContent).not.toContain("Ask the user for these only");
    expect(container.textContent).not.toContain("batteryType");
    expect(container.textContent).not.toContain("failed");
  });

  it("RA-2475b: should still draw the error card for a plain error result", () => {
    const container = renderOutput({ error: "boom" });
    expect(screen.getByText("calculateIEEE485 failed")).toBeInTheDocument();
    expect(screen.getByText("ERROR")).toBeInTheDocument();
    expect(container.textContent).toContain("boom");
  });

  it("RA-2475c: should keep telling the model to ask for only the missing inputs", () => {
    expect(out.needsInput).toBe(true);
    expect(out.missing).toEqual(["batteryType"]);
    expect(String(out.error)).toContain("Ask the user for these only.");
    expect(String(out.error)).toContain("batteryType");
  });

  it("should pin the consequences: no footer actions, and the marker is exact", () => {
    expect(getActionsForTool("calculateIEEE485", {}, out)).toEqual([]);
    expect(isNeedsInput({ error: "boom" })).toBe(false);
    expect(isNeedsInput({ needsInput: true })).toBe(false);
    expect(isNeedsInput(null)).toBe(false);
  });

});

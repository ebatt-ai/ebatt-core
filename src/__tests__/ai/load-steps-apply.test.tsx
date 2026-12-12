// @vitest-environment jsdom
/**
 * EBATT-249 Sprint 5 — LoadStepsApplySection tests.
 *
 * Covers the four spec test cases:
 *  1. Subset of rows selected → patchContext called once with the exact PC
 *     payload (presetId:null, only-checked steps, NO `source` key).
 *  2. needsVoltage → Apply disabled, voltage note shown, patchContext never called.
 *  3. Existing non-empty loadProfile.steps → first click arms a replace
 *     confirmation; patchContext fires only after the confirm click.
 *  4. project == null → no Apply affordance; "open a project" note rendered.
 *  + guard: button disabled when zero rows checked.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { ParseLoadResult } from "@/lib/project-documents/load-bridge";

// Controllable provider mock.
const patchContext = vi.fn().mockResolvedValue(undefined);
let projectMock: { loadProfile?: { presetId: string | null; steps: unknown[] } } | null;

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({ project: projectMock, patchContext }),
}));

import { LoadStepsApplySection } from "@/components/ai/cards/LoadStepsApplySection";

function okResult(): ParseLoadResult {
  return {
    status: "ok",
    skippedCount: 0,
    steps: [
      { durationMinutes: 30, loadKw: 1.5, label: "Relays", source: "extracted" },
      { durationMinutes: 60, loadKw: 2.0, label: "Comms", source: "extracted" },
      { durationMinutes: 10, loadKw: 5.0, label: "Tripping", source: "extracted" },
    ],
  };
}

beforeEach(() => {
  patchContext.mockClear();
  projectMock = { loadProfile: { presetId: null, steps: [] } };
});

afterEach(() => cleanup());

describe("LoadStepsApplySection", () => {
  it("applies only the checked rows in PC shape with no source key", async () => {
    render(<LoadStepsApplySection loadSteps={okResult()} />);

    // Uncheck the third row → two of three selected.
    await userEvent.click(screen.getByLabelText("Include Tripping"));
    await userEvent.click(
      screen.getByRole("button", { name: /Apply 2 extracted load/i }),
    );

    expect(patchContext).toHaveBeenCalledTimes(1);
    expect(patchContext).toHaveBeenCalledWith({
      loadProfile: {
        presetId: null,
        steps: [
          { durationMinutes: 30, loadKw: 1.5, label: "Relays" },
          { durationMinutes: 60, loadKw: 2.0, label: "Comms" },
        ],
      },
    });
    // No `source` key leaked onto any applied step.
    const patch = patchContext.mock.calls[0][0] as {
      loadProfile: { steps: Record<string, unknown>[] };
    };
    for (const step of patch.loadProfile.steps) {
      expect(step).not.toHaveProperty("source");
    }
  });

  it("disables Apply and shows a voltage note when needsVoltage", async () => {
    const needsVoltage: ParseLoadResult = {
      status: "needsVoltage",
      ampsOnlyCount: 2,
      skippedCount: 0,
      steps: [
        { durationMinutes: 30, loadKw: 1.5, label: "Relays", source: "extracted" },
      ],
    };
    render(<LoadStepsApplySection loadSteps={needsVoltage} />);

    const button = screen.getByRole("button", { name: /extracted load/i });
    expect(button).toBeDisabled();
    expect(screen.getByText(/System voltage required/i)).toBeInTheDocument();

    await userEvent.click(button);
    expect(patchContext).not.toHaveBeenCalled();
  });

  it("arms a replace confirmation before overwriting existing steps", async () => {
    projectMock = {
      loadProfile: {
        presetId: null,
        steps: [{ durationMinutes: 15, loadKw: 1.0, label: "old" }],
      },
    };
    render(<LoadStepsApplySection loadSteps={okResult()} />);

    // First click arms the confirmation — patchContext NOT yet called.
    await userEvent.click(
      screen.getByRole("button", { name: /Apply 3 extracted load/i }),
    );
    expect(patchContext).not.toHaveBeenCalled();
    const confirm = screen.getByRole("button", {
      name: /Replace 1 existing step/i,
    });
    expect(confirm).toBeInTheDocument();

    // Confirm click fires the PATCH.
    await userEvent.click(confirm);
    expect(patchContext).toHaveBeenCalledTimes(1);
  });

  it("renders an open-a-project note and no Apply button when project is null", () => {
    projectMock = null;
    render(<LoadStepsApplySection loadSteps={okResult()} />);

    expect(screen.getByText(/Open a project/i)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("disables Apply when zero rows are checked", async () => {
    render(<LoadStepsApplySection loadSteps={okResult()} />);

    await userEvent.click(screen.getByLabelText("Include Relays"));
    await userEvent.click(screen.getByLabelText("Include Comms"));
    await userEvent.click(screen.getByLabelText("Include Tripping"));

    const button = screen.getByRole("button", { name: /Apply 0 extracted load/i });
    expect(button).toBeDisabled();
  });
});

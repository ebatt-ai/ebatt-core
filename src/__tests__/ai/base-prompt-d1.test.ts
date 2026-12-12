/**
 * EBATT-552 Sprint 3: the base prompt describes the project, not the workflow.
 *
 * Workflow step executors can no longer be run from chat, so the base prompt
 * must not tell the model to advance, resume or create workflow steps. The two
 * re-keyed deliverable tools read the project record, keyed by `projectId`.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { BATTERY_ASSISTANT_PROMPT } from "@/lib/ai/system-prompts";

const RETIRED_WORKFLOW_GUIDANCE = [
  "## Workflow State API",
  "/api/v1/project-workflow/",
  "offer to continue execution",
  "When resuming a workflow",
  "Start design workflow",
  "workflow creation",
  "sizing + spatial workflow steps",
  "logistics workflow step",
];

describe("base prompt D1 wording (EBATT-552)", () => {
  it.each(RETIRED_WORKFLOW_GUIDANCE)(
    "should not contain retired workflow guidance %j",
    (retired) => {
      expect(BATTERY_ASSISTANT_PROMPT).not.toContain(retired);
    },
  );

  it("should offer installation docs from the saved IEEE 485 result", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("saved IEEE 485 result");
  });

  it("should tell the model to pass the active project's id as projectId", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain(
      "passing the active project's id as `projectId`",
    );
  });

  it("should gate the container loading plan on the project's selected battery", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain(
      "PROJECT RECORD shows a selected battery with a quantity",
    );
  });
});

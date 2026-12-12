/**
 * EBATT-499 Sprint 1 — unit tests for the uniform "project not available to
 * you" denial value (AC#2).
 *
 * The value is returned for BOTH "the project id does not exist" and "the
 * project exists but you do not own it", so that no AI tool can leak the
 * difference. These tests pin the properties that make that hold: a
 * two-key shape, a single-argument pure builder with no seam for a reason
 * code, the literal already in production use, and disjointness from the
 * unauthenticated `authRequired` signal.
 *
 * Sprint 1 adds the value only — it has zero callers (spec §4.3). This file
 * mocks nothing and needs no D1/env binding.
 *
 * EBATT-508 Sprint 1 adds the sibling workflow-keyed value
 * (`buildWorkflowNotFoundResult`, cases EBATT-508 T7-T8), also with no callers.
 */
import { describe, it, expect } from "vitest";
import {
  buildProjectNotFoundResult,
  buildAuthRequiredResult,
  buildWorkflowNotFoundResult,
  PROJECT_NOT_FOUND_MESSAGE,
  WORKFLOW_NOT_FOUND_MESSAGE,
} from "../auth-required";

describe("EBATT-499 buildProjectNotFoundResult (Sprint 1)", () => {
  it("should return exactly two keys: error and projectId", () => {
    expect(buildProjectNotFoundResult("p-1")).toEqual({
      error: "Project not found",
      projectId: "p-1",
    });
    // toEqual alone would still pass if a third key were added, so the key
    // count is the assertion that actually guards the shape.
    expect(Object.keys(buildProjectNotFoundResult("p-1"))).toHaveLength(2);
  });

  it("should produce an identical value for a nonexistent id and an unowned existing id", () => {
    // AC#2. The two call sites below stand for the two conditions a caller
    // must not be able to tell apart.
    const nonexistentId = buildProjectNotFoundResult("proj-abc");
    const unownedExistingId = buildProjectNotFoundResult("proj-abc");

    expect(nonexistentId).toEqual(unownedExistingId);
    expect(JSON.stringify(nonexistentId)).toBe(JSON.stringify(unownedExistingId));

    // What this does and does not prove. The identity above is trivially true
    // BECAUSE the builder is pure and takes one argument — and that triviality
    // IS the property under test: there is no seam through which a caller
    // could pass a reason. The arity assertion is what gives it regression
    // value: a future `reason?: string` second parameter is a counted
    // parameter and turns this red.
    expect(buildProjectNotFoundResult).toHaveLength(1);
    // Honest limit: arity does not catch someone widening the existing
    // `projectId` parameter into an options object. No unit assertion can.
    // RA-499c (Sprint 2) is the edge-level guard for that.
  });

  it("should use the literal that project-context-tools.ts already returns", () => {
    // Asserted against the hardcoded literal rather than by importing
    // project-context-tools.ts:171 — that module pulls in tool factories and
    // D1-touching helpers, which would drag a binding requirement into this
    // file and defeat the standalone-load test below.
    expect(PROJECT_NOT_FOUND_MESSAGE).toBe("Project not found");
  });

  it("should carry a discriminant disjoint from the authRequired signal", () => {
    // `in` rather than toBeUndefined(): key-absence is the property, and
    // toBeUndefined() cannot distinguish an absent key from a present
    // undefined one.
    expect("authRequired" in buildProjectNotFoundResult("p-1")).toBe(false);
    expect("error" in buildAuthRequiredResult("resume your project")).toBe(false);
  });

  it("should build a plain object from a module that imports cleanly on its own", async () => {
    expect(Object.getPrototypeOf(buildProjectNotFoundResult("p-1"))).toBe(
      Object.prototype,
    );
    await expect(import("../auth-required")).resolves.toBeDefined();
    // Honest limit: this proves the module imports cleanly under vitest's node
    // environment with no env/D1 in scope. It does not prove the absence of an
    // `import` statement, and it is not a Workers-runtime check.
  });
});

describe("EBATT-508 buildWorkflowNotFoundResult (Sprint 1)", () => {
  it("EBATT-508 T7: should return exactly two keys: error and workflowId", () => {
    expect(buildWorkflowNotFoundResult("wf-1")).toEqual({
      error: "Workflow not found",
      workflowId: "wf-1",
    });
    // As above: toEqual alone passes with an extra key, so count them.
    expect(Object.keys(buildWorkflowNotFoundResult("wf-1"))).toHaveLength(2);
  });

  it("EBATT-508 T8: should stay distinct from the project value with no reason seam", () => {
    expect(WORKFLOW_NOT_FOUND_MESSAGE).not.toBe(PROJECT_NOT_FOUND_MESSAGE);
    // Adding the workflow value must not widen the project value's shape.
    expect(Object.keys(buildProjectNotFoundResult("p-1"))).toEqual(["error", "projectId"]);
    // Same no-reason-seam guard as the EBATT-499 arity assertion above.
    expect(buildWorkflowNotFoundResult).toHaveLength(1);
    expect("authRequired" in buildWorkflowNotFoundResult("wf-1")).toBe(false);
  });
});

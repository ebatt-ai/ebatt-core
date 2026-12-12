/**
 * Tests for the pre-issue QA checklist (EBATT-255 Sprint 4).
 * Covers the §5 Sprint-4 QA branch cases: all-green pass, each failing check
 * surfacing its fix link, and the verdict shape.
 */
import { describe, it, expect } from "vitest";
import { runPreIssueQa, type PreIssueQaInput } from "../design-qa";

const allGreen: PreIssueQaInput = {
  titleBlockComplete: true,
  unwaivedViolationCount: 0,
  topologyStale: false,
  ventilationResultPresent: true,
};

describe("runPreIssueQa (EBATT-255 Sprint 4)", () => {
  it("all-green input passes with no failures", () => {
    const result = runPreIssueQa(allGreen);
    expect(result.pass).toBe(true);
    expect(result.failures).toEqual([]);
  });

  it("stale topology fails with the resync fix link", () => {
    const result = runPreIssueQa({ ...allGreen, topologyStale: true });
    expect(result.pass).toBe(false);
    expect(result.failures).toEqual([
      { check: "Battery topology stale", fixHref: "/design-studio?resync=topology" },
    ]);
  });

  it("incomplete title block fails with the output-panel fix link", () => {
    const result = runPreIssueQa({ ...allGreen, titleBlockComplete: false });
    expect(result.pass).toBe(false);
    expect(result.failures[0]).toEqual({
      check: "Title block incomplete",
      fixHref: "/design-studio?panel=output",
    });
  });

  it("unwaived violations fail with the count in the check label", () => {
    const result = runPreIssueQa({ ...allGreen, unwaivedViolationCount: 3 });
    expect(result.pass).toBe(false);
    expect(result.failures[0]).toEqual({
      check: "3 unwaived violation(s)",
      fixHref: "/design-studio",
    });
  });

  it("missing ventilation result fails with the safety-panel fix link", () => {
    const result = runPreIssueQa({ ...allGreen, ventilationResultPresent: false });
    expect(result.pass).toBe(false);
    expect(result.failures[0]).toEqual({
      check: "Ventilation result missing",
      fixHref: "/design-studio?panel=safety",
    });
  });

  it("multiple failures accumulate one entry each", () => {
    const result = runPreIssueQa({
      titleBlockComplete: false,
      unwaivedViolationCount: 2,
      topologyStale: true,
      ventilationResultPresent: false,
    });
    expect(result.pass).toBe(false);
    expect(result.failures).toHaveLength(4);
  });
});

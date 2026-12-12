/**
 * EBATT-BUGFIX-1578 — responseDetail() formatter (scripts/lib/probe-response-detail.ts).
 * Pure: no I/O.
 */
import { describe, it, expect } from "vitest";
import { responseDetail } from "../../../scripts/lib/probe-response-detail";

const PREFIX_500 = "status=500 body=";

describe("responseDetail", () => {
  it("should print the status and the whole JSON body when it is under the cap", () => {
    expect(responseDetail(404, '{"error":"No workflow found for this project"}')).toBe(
      'status=404 body={"error":"No workflow found for this project"}',
    );
  });

  it("should truncate an HTML 500 body longer than the cap to exactly max characters", () => {
    const longText = `<html>${"x".repeat(500)}`;
    const capped = responseDetail(500, longText, 50);
    expect(capped.startsWith(`${PREFIX_500}<html>`)).toBe(true);
    expect(capped.slice(PREFIX_500.length)).toHaveLength(50);
    expect(responseDetail(500, longText).slice(PREFIX_500.length)).toHaveLength(300);
  });

  it("should collapse newlines to spaces before truncating", () => {
    expect(responseDetail(500, "Error\nat line 1\r\nat line 2")).toBe(
      `${PREFIX_500}Error at line 1 at line 2`,
    );
    expect(responseDetail(500, "a\r\nb", 3)).toBe(`${PREFIX_500}a b`);
  });

  it("should print body=<empty> for an empty body", () => {
    expect(responseDetail(502, "")).toBe("status=502 body=<empty>");
  });
});

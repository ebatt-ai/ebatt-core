/**
 * EBATT-836 — the add-invitations refusal phrases (spec §4.5, §5 test case 11).
 *
 * Cases 1-3 pin the four phrases, the "row" fallback and the unmapped field. Case 4 reads the module
 * as text: it has no specifier and no alias, so tsx and the console both load it without a bundler.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { invitationIssueLines } from "@/lib/interviews/operator-invitation-refusal-api";

/** Block and line comments removed, as operator-api.test.ts:78-82 does. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

describe("EBATT-836 — invitation refusal phrases", () => {
  it("case 1: each row field reads its plain phrase under Line N", () => {
    const rows: ReadonlyArray<readonly [string, string]> = [
      ["email", "not a valid email address"],
      ["personName", "not a valid name"],
      ["organisationName", "not a valid organisation name"],
      ["channelRole", "not a valid channel role"],
    ];
    for (const [field, phrase] of rows) {
      expect(invitationIssueLines({ issues: [{ path: ["invitations", 1, field] }] }), field)
        .toEqual([`Line 2: ${phrase}`]);
    }
  });

  it("case 2: a missing or non-string third segment stays row, an unmapped one stays raw", () => {
    expect(invitationIssueLines({ issues: [{ path: ["invitations", 0] }] })).toEqual(["Line 1: row"]);
    expect(invitationIssueLines({ issues: [{ path: ["invitations", 0, 7] }] })).toEqual(["Line 1: row"]);
    expect(invitationIssueLines({ issues: [{ path: ["invitations", 0, "foo"] }] })).toEqual(["Line 1: foo"]);
  });

  it("case 3: a non-object details or a non-array issues yields no lines", () => {
    expect(invitationIssueLines({})).toEqual([]);
    expect(invitationIssueLines({ issues: "x" })).toEqual([]);
    expect(invitationIssueLines({ issues: [{}] })).toEqual([]);
  });

  it("case 4: the module has no specifier, no re-export and no alias", () => {
    const source = readFileSync(join(process.cwd(), "src/lib/interviews/operator-invitation-refusal-api.ts"), "utf-8");
    const body = stripComments(source);

    expect(body.match(/^[ \t]*import\b/gm) ?? []).toEqual([]);
    expect([...body.matchAll(/^[ \t]*export\b[^;]*?\bfrom\s*["']/gm)]).toEqual([]);
    expect(body).not.toContain("@/");
  });
});

/**
 * EBATT-949 Sprint 1 — the interviewer eval points at its own lane constant.
 *
 * Regression fence: `scripts/eval-interview-ai.ts` must import and use
 * `INTERVIEWER_MODEL`, never `DEFAULT_MODEL`. When the Assistant's chat lane
 * moves, the interviewer's approved eval baseline must not move with it.
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const SOURCE = readFileSync(
  path.join(REPO_ROOT, "scripts/eval-interview-ai.ts"),
  "utf8",
);

describe("eval-interview-ai model pin (EBATT-949)", () => {
  it("imports INTERVIEWER_MODEL from ../src/lib/ai/provider", () => {
    expect(SOURCE).toMatch(
      /import\s*\{\s*INTERVIEWER_MODEL\s*\}\s*from\s*["']\.\.\/src\/lib\/ai\/provider["']/,
    );
  });

  it("contains no DEFAULT_MODEL token anywhere in the file", () => {
    expect(SOURCE).not.toContain("DEFAULT_MODEL");
  });
});

/**
 * EBATT-733: scripts/ci-interview-scope.sh decides whether the gating `interview-e2e` job runs the
 * interview journeys for a PR. Fails open, exact path list from PRD ic-e2e §5; this pins both.
 * Spawns the script the way guards.yml calls it, the ci-guard-scope.test.ts pattern.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import * as path from "node:path";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const SCRIPT = path.join(REPO_ROOT, "scripts/ci-interview-scope.sh");

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function scope(args: string[]): RunResult {
  return spawnSync("bash", [SCRIPT, ...args], { cwd: REPO_ROOT, encoding: "utf-8" });
}

function stdoutOf(args: string[]): string {
  const r = scope(args);
  expect(r.status).toBe(0);
  return r.stdout.trim();
}

describe("ci-interview-scope", () => {
  const interviewPaths = [
    "src/app/interview/page.tsx",
    "src/app/admin-interviews/page.tsx",
    "src/app/api/v1/interviews/needs-survey/route.ts",
    "src/app/api/v1/admin/interviews/cohorts/route.ts",
    "src/components/interview/WithdrawPanel.tsx",
    "src/components/admin-interviews/EvidenceBoard.tsx",
    "src/lib/interviews/invitation-send.ts",
    "src/lib/comms/resend.ts",
    "migrations/0100_interview-capture-core.sql",
    "e2e/interviews/harness.runtime.spec.ts",
  ];

  it.each(interviewPaths)("runs the suite when a PR touches %s", (file) => {
    expect(stdoutOf(["--files", file])).toBe("run=true");
  });

  const harnessFiles = [
    ".github/workflows/interview-e2e.yml",
    "scripts/ci-interview-scope.sh",
    "playwright.interviews.config.ts",
  ];

  it.each(harnessFiles)("runs the suite when the harness file %s changes", (file) => {
    expect(stdoutOf(["--files", file])).toBe("run=true");
  });

  const unrelatedPaths = [
    "docs/BUILD-PRIORITY.md",
    "src/lib/calculations/shared/types.ts",
    "src/lib/comms/notify.ts",
    "e2e/interview-ai-ui.runtime.spec.ts",
  ];

  it.each(unrelatedPaths)("skips the suite when only %s changes", (file) => {
    expect(stdoutOf(["--files", file])).toBe("run=false");
  });

  it("fails open with run=true on an unknown base ref", () => {
    const r = scope(["definitely-not-a-ref-733"]);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe("run=true");
    expect(r.stderr).toContain("cannot diff");
  });

  it("prints run=false when --files is given no files", () => {
    expect(stdoutOf(["--files"])).toBe("run=false");
  });
});

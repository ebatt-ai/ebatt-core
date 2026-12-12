import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

// scripts/ci-guard-scope.sh replaced the `paths:` filters of bundle-guard.yml,
// worker-guard.yml and cosmic-guard.yml when the three became one `guards` job
// (2026-09-27). This proves the scopes did not drift: every entry of each
// retired filter (frozen in fixtures/ci-mirror-pairs) must switch its guard on,
// and a change outside all of them must switch every guard off.

const REPO_ROOT = path.resolve(__dirname, "../../..");
const SCRIPT = path.join(REPO_ROOT, "scripts/ci-guard-scope.sh");
const PAIRS = path.join(__dirname, "fixtures/ci-mirror-pairs");

type Scope = Record<"scaffold" | "worker" | "bundle" | "any", string>;

function scope(args: string[]): Scope {
  const r = spawnSync("bash", [SCRIPT, ...args], { cwd: REPO_ROOT, encoding: "utf-8" });
  expect(r.status).toBe(0);
  return Object.fromEntries(
    r.stdout.trim().split("\n").map((l) => l.split("=") as [string, string]),
  ) as Scope;
}

/** The `paths:` entries of a retired workflow, minus its own file. */
function retiredPaths(file: string): string[] {
  const text = fs.readFileSync(path.join(PAIRS, file), "utf-8");
  const block = text.split(/^ {4}paths:\n/m)[1] ?? "";
  const entries = [...block.matchAll(/^ {6}- "([^"]+)"$/gm)].map((m) => m[1]);
  return entries.filter((p) => !p.startsWith(".github/workflows/"));
}

/** A concrete file a GitHub glob matches: `**` becomes a nested file name. */
function sample(glob: string): string {
  return glob.replace("**", "nested/dir/file.ts");
}

describe("ci-guard-scope", () => {
  const cases: Array<[string, keyof Scope]> = [
    ["cosmic-guard.yml", "scaffold"],
    ["worker-guard.yml", "worker"],
    ["bundle-guard.yml", "bundle"],
  ];

  for (const [file, key] of cases) {
    it(`switches ${key} on for every path ${file} used to filter on`, () => {
      const globs = retiredPaths(file);
      expect(globs.length).toBeGreaterThan(1);
      for (const g of globs) {
        const out = scope(["--files", sample(g)]);
        expect({ glob: g, [key]: out[key], any: out.any }).toEqual({
          glob: g,
          [key]: "true",
          any: "true",
        });
      }
    });
  }

  it("runs no guard for a change outside every scope", () => {
    expect(scope(["--files", "docs/audits/x.md", ".github/ra-legs/1000-x.sh"])).toEqual({
      scaffold: "false",
      worker: "false",
      bundle: "false",
      any: "false",
    });
  });

  it("does not treat a sibling prefix as in scope", () => {
    const out = scope(["--files", "src/components/3dx/a.ts", "src/middleware.tsx"]);
    expect(out.bundle).toBe("false");
    expect(out.scaffold).toBe("false");
  });

  it("runs every guard when its own workflow or scope script changes", () => {
    for (const f of [".github/workflows/guards.yml", "scripts/ci-guard-scope.sh"]) {
      expect(scope(["--files", f])).toEqual({
        scaffold: "true",
        worker: "true",
        bundle: "true",
        any: "true",
      });
    }
  });

  it("runs the worker guards for ee/ and the org-scope guard files (EBATT-673)", () => {
    for (const file of [
      "ee/quotes/acceptance.ts",
      "scripts/org-scope-guard.ts",
      "scripts/org-scope-baseline.json",
      "scripts/lib/sql-string-literals.ts",
    ]) {
      expect({ file, ...scope(["--files", file]) }).toEqual({
        file,
        scaffold: "false",
        worker: "true",
        bundle: "false",
        any: "true",
      });
    }
  });

  it("fails closed — runs every guard — when the base ref cannot be resolved", () => {
    expect(scope(["origin/no-such-branch-ebatt-guard-scope"])).toEqual({
      scaffold: "true",
      worker: "true",
      bundle: "true",
      any: "true",
    });
  });
});
